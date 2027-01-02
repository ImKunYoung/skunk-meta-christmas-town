import {
  MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR,
  MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR,
  MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT,
  MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  MEETING_SCREEN_ANNOTATION_POINTER_THROTTLE_MS,
  MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
  MEETING_SCREEN_DEFAULT_FPS,
  MEETING_SCREEN_MAX_SHARERS,
  MEETING_SCREEN_MAX_VIEWERS,
  MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
  validateMeetingScreenAnnotation,
} from '../shared/meeting.js';
import {
  createDynamicTablistController,
  createFullscreenFocusController,
  focusElement,
  preserveFocusAcrossUpdate,
  setElementDisabled,
  setElementHidden,
} from './focus.js';
import { t } from './i18n-core.js';
import { setInlineStatusState } from './inline-status.js';
import { createKeyboard2DSurfaceController } from './meeting-keyboard-surface.js';
import { resolveDoc, resolveMeetingActorName } from './meeting-runtime-helpers.js';
import {
  clampScreenViewport,
  clientPointToVideoNormalized,
  computeAnchoredScreenViewport,
  computeVideoContentRect,
  createScreenAnnotationStore,
  formatScreenVideoTransform,
  MEETING_SCREEN_DEFAULT_VIEWPORT,
  MEETING_SCREEN_ZOOM_DOUBLE_CLICK,
  MEETING_SCREEN_ZOOM_MAX,
  MEETING_SCREEN_ZOOM_MIN,
  MEETING_SCREEN_ZOOM_STEP,
  renderScreenAnnotationCanvas,
  renderScreenPointersLayer,
} from './meeting-screen-annotation.js';
import { createMeetingScreenShareController } from './meeting-screen-share.js';

export const MEETING_SCREEN_ANNOUNCE_KEY = 'meeting-screen';

export const MEETING_SCREEN_BODY_INNER_HTML = `    <div class="meeting-screen-meta-row reflow-row">
      <span id="meeting-screen-live-pill" class="meeting-screen-live-pill" role="status" aria-live="polite" aria-atomic="true" data-state="idle">
        <span class="meeting-screen-live-dot" aria-hidden="true"></span>
        <span id="meeting-screen-live-label" data-i18n="meeting.screenStatusIdle">Ready</span>
      </span>
      <span id="meeting-screen-telemetry" class="meeting-screen-telemetry"></span>
    </div>
    <div id="meeting-screen-switcher" class="meeting-screen-switcher reflow-row" hidden>
      <div id="meeting-screen-sharer-tabs" class="meeting-screen-sharer-tabs" role="tablist" aria-label="Active screen shares" data-i18n-aria-label="meeting.screenSharerTabsAria"></div>
      <span id="meeting-screen-switcher-hint" class="meeting-screen-switcher-hint"></span>
    </div>
    <div id="meeting-screen-stage" class="meeting-screen-stage" data-state="idle" data-annotation-mode="off" data-zoomed="false" data-panning="false">
      <video id="meeting-screen-video" class="meeting-screen-video" autoplay playsinline muted aria-label="Live shared screen video" data-i18n-aria-label="meeting.screenVideoAria"></video>
      <canvas id="meeting-screen-annotation-canvas" class="meeting-screen-annotation-canvas" aria-hidden="true"></canvas>
      <div id="meeting-screen-pointers-layer" class="meeting-screen-pointers-layer" aria-hidden="true"></div>
      <div id="meeting-screen-fs-status-pill" class="meeting-screen-fs-status-pill" aria-hidden="true" hidden>
        <span class="meeting-screen-live-dot" aria-hidden="true"></span>
        <span id="meeting-screen-fs-status-label">Live · 100%</span>
      </div>
      <div id="meeting-screen-overlay" class="meeting-screen-overlay" data-state="idle">
        <p id="meeting-screen-overlay-title" class="meeting-screen-overlay-title" data-i18n="meeting.screenIdleTitle">Share your screen, window, or browser tab</p>
        <p id="meeting-screen-overlay-detail" class="meeting-screen-overlay-detail" data-i18n="meeting.screenIdleDetail">Live video stays direct between participants in this meeting spot.</p>
        <button id="meeting-screen-overlay-reconnect-btn" type="button" class="meeting-tool-btn meeting-tool-btn-primary meeting-screen-reconnect-btn target-min reflow-btn" data-i18n="meeting.screenReconnect" aria-label="Reconnect to shared screen" data-i18n-aria-label="meeting.screenReconnectAria" hidden>Reconnect</button>
      </div>
      <div id="meeting-screen-autoplay-prompt" class="meeting-screen-autoplay-prompt" hidden>
        <button id="meeting-screen-unmute-btn" type="button" class="meeting-tool-btn meeting-tool-btn-primary meeting-screen-unmute-btn target-min reflow-btn" data-i18n="meeting.screenUnmuteAudio" aria-label="Unmute audio for shared screen" data-i18n-aria-label="meeting.screenUnmuteAudioAria">Unmute audio</button>
      </div>
      <div id="meeting-screen-fs-toolbar" class="meeting-screen-fs-toolbar" role="toolbar" aria-label="Fullscreen screen annotation controls" data-i18n-aria-label="meeting.screenFsToolbarAria" hidden>
        <div class="meeting-screen-fs-toolbar-pill reflow-row">
          <div class="meeting-screen-annotation-group reflow-row" role="group" aria-label="Live annotation mode" data-i18n-aria-label="meeting.screenAnnotationModeAria">
            <button id="meeting-screen-fs-annotate-off" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="off" aria-pressed="true" data-i18n="meeting.screenAnnotateOff" disabled>Off</button>
            <button id="meeting-screen-fs-annotate-pointer" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="pointer" aria-pressed="false" data-i18n="meeting.screenAnnotatePointer" disabled>Pointer</button>
            <button id="meeting-screen-fs-annotate-draw" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="draw" aria-pressed="false" data-i18n="meeting.screenAnnotateDraw" disabled>Draw</button>
          </div>
          <span id="meeting-screen-fs-annotate-hint" class="meeting-screen-annotate-hint reflow-pill" data-i18n="meeting.screenAnnotateFadeHint">Fades in 4s</span>
          <span id="meeting-screen-fs-lock-divider" class="meeting-screen-fs-divider" aria-hidden="true" hidden></span>
          <span id="meeting-screen-fs-lock-badge" class="meeting-screen-fs-lock-badge reflow-pill" hidden>
            <svg class="meeting-screen-fs-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            <span id="meeting-screen-fs-lock-text"></span>
          </span>
          <span class="meeting-screen-fs-divider" aria-hidden="true"></span>
          <div class="meeting-screen-zoom-group reflow-row" role="group" aria-label="Screen zoom controls" data-i18n-aria-label="meeting.screenZoomControlsAria">
            <button id="meeting-screen-fs-zoom-out-btn" type="button" class="meeting-screen-zoom-btn target-min reflow-btn" aria-label="Zoom out shared screen" data-i18n-aria-label="meeting.screenZoomOutAria" disabled>-</button>
            <button id="meeting-screen-fs-zoom-readout-btn" type="button" class="meeting-screen-zoom-readout target-min reflow-btn" aria-label="100% — Reset shared screen zoom" disabled>100%</button>
            <button id="meeting-screen-fs-zoom-in-btn" type="button" class="meeting-screen-zoom-btn target-min reflow-btn" aria-label="Zoom in shared screen" data-i18n-aria-label="meeting.screenZoomInAria" disabled>+</button>
            <button id="meeting-screen-fs-zoom-reset-btn" type="button" class="meeting-screen-zoom-reset-btn target-min reflow-btn" data-i18n="meeting.screenZoomReset" aria-label="Reset shared screen zoom to 100%" data-i18n-aria-label="meeting.screenZoomResetBtnAria" disabled>Reset</button>
          </div>
          <span class="meeting-screen-fs-divider" aria-hidden="true"></span>
          <button id="meeting-screen-fs-exit-btn" type="button" class="meeting-screen-fs-exit-btn target-min reflow-btn">
            <svg class="meeting-screen-fs-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span data-i18n="meeting.screenExitFullscreen">Exit fullscreen</span>
          </button>
        </div>
      </div>
    </div>
    <div class="meeting-screen-actions reflow-row">
      <div class="meeting-screen-primary-actions">
        <button id="meeting-screen-share-btn" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.screenShareStart">Share screen</button>
        <label id="meeting-screen-audio-toggle-label" for="meeting-screen-audio-toggle" class="meeting-tool-btn meeting-screen-audio-toggle target-min reflow-btn">
          <input id="meeting-screen-audio-toggle" class="meeting-screen-audio-checkbox" type="checkbox" checked aria-label="Share audio from tab or system" data-i18n-aria-label="meeting.screenShareAudioToggleAria" />
          <span data-i18n="meeting.screenShareAudioToggle">Share audio</span>
        </label>
        <button id="meeting-screen-reconnect-btn" type="button" class="meeting-tool-btn meeting-screen-reconnect-btn target-min reflow-btn" data-i18n="meeting.screenReconnect" aria-label="Reconnect to shared screen" data-i18n-aria-label="meeting.screenReconnectAria" hidden>Reconnect</button>
        <button id="meeting-screen-stop-btn" type="button" class="meeting-tool-btn meeting-screen-stop-btn target-min reflow-btn" data-i18n="meeting.screenShareStop" hidden>Stop sharing</button>
        <button id="meeting-screen-force-stop-btn" type="button" class="meeting-tool-btn meeting-screen-stop-btn target-min reflow-btn" data-i18n="meeting.screenHostForceStop" hidden>Force stop</button>
      </div>
      <div id="meeting-screen-annotation-controls" class="meeting-screen-annotation-controls">
        <div class="meeting-screen-annotation-group" role="group" aria-label="Live annotation mode" data-i18n-aria-label="meeting.screenAnnotationModeAria">
          <button id="meeting-screen-annotate-off" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="off" aria-pressed="true" data-i18n="meeting.screenAnnotateOff" disabled>Off</button>
          <button id="meeting-screen-annotate-pointer" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="pointer" aria-pressed="false" data-i18n="meeting.screenAnnotatePointer" disabled>Pointer</button>
          <button id="meeting-screen-annotate-draw" type="button" class="meeting-screen-annotate-btn target-min reflow-btn" data-annotate-mode="draw" aria-pressed="false" data-i18n="meeting.screenAnnotateDraw" disabled>Draw</button>
        </div>
        <span id="meeting-screen-annotate-hint" class="meeting-screen-annotate-hint" data-i18n="meeting.screenAnnotateFadeHint">Fades in 4s</span>
      </div>
      <div id="meeting-screen-audio-controls" class="meeting-screen-audio-controls" role="group" aria-label="Shared screen audio controls" data-i18n-aria-label="meeting.screenAudioControlsAria" hidden>
        <button id="meeting-screen-audio-mute-btn" type="button" class="meeting-tool-btn meeting-screen-audio-mute-btn target-min reflow-btn" aria-pressed="false" aria-label="Mute shared screen audio" data-i18n-aria-label="meeting.screenAudioMuteAria" disabled>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-voice"/><path class="meeting-screen-mute-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <span id="meeting-screen-audio-status" class="meeting-screen-audio-status" data-i18n="meeting.screenAudioNone">No audio</span>
        <input id="meeting-screen-audio-volume" class="meeting-screen-audio-volume" type="range" min="0" max="100" step="1" value="75" aria-label="Shared screen audio volume" data-i18n-aria-label="meeting.screenAudioVolumeAria" aria-valuetext="75%" disabled />
      </div>
      <div class="meeting-screen-view-actions reflow-row" role="group" aria-label="Screen view controls" data-i18n-aria-label="meeting.screenViewControlsAria">
        <div class="meeting-screen-zoom-group reflow-row" role="group" aria-label="Screen zoom controls" data-i18n-aria-label="meeting.screenZoomControlsAria">
          <button id="meeting-screen-zoom-out-btn" type="button" class="meeting-screen-zoom-btn target-min reflow-btn" aria-label="Zoom out shared screen" data-i18n-aria-label="meeting.screenZoomOutAria" disabled>-</button>
          <button id="meeting-screen-zoom-reset-btn" type="button" class="meeting-screen-zoom-readout target-min reflow-btn" aria-label="100% — Reset shared screen zoom" disabled>100%</button>
          <button id="meeting-screen-zoom-in-btn" type="button" class="meeting-screen-zoom-btn target-min reflow-btn" aria-label="Zoom in shared screen" data-i18n-aria-label="meeting.screenZoomInAria" disabled>+</button>
        </div>
        <button id="meeting-screen-fullscreen-btn" type="button" class="meeting-tool-btn meeting-screen-view-btn target-min reflow-btn" data-i18n="meeting.screenFullscreen" disabled>Fullscreen</button>
        <button id="meeting-screen-pip-btn" type="button" class="meeting-tool-btn meeting-screen-view-btn target-min reflow-btn" data-i18n="meeting.screenPip" disabled>Picture-in-Picture</button>
      </div>
    </div>`;

export const MEETING_SCREEN_BODY_HTML = `  <div id="meeting-screen-body" class="meeting-screen-body" role="tabpanel" aria-labelledby="meeting-screen-toggle" data-world-wheel-ignore="true" hidden>
${MEETING_SCREEN_BODY_INNER_HTML}
  </div>`;

export function mountMeetingScreenBody(
  screenBodyEl = null,
  { getElementById = null, applyStaticLocale = null } = {},
) {
  const target =
    screenBodyEl ??
    getElementById?.('meeting-screen-body') ??
    (typeof document !== 'undefined' ? document.getElementById('meeting-screen-body') : null);
  if (!target) return null;
  const alreadyMounted = Boolean(
    getElementById?.('meeting-screen-stage') ?? target.querySelector?.('#meeting-screen-stage'),
  );
  if (!alreadyMounted && 'innerHTML' in target) {
    target.innerHTML = MEETING_SCREEN_BODY_INNER_HTML;
    applyStaticLocale?.(target);
  }
  return target;
}

export function createMeetingScreenHudController({
  screenToggleEl = null,
  screenBodyEl = null,
  screenSummaryEl = null,
  screenLivePillEl = null,
  screenLiveLabelEl = null,
  screenTelemetryEl = null,
  screenSwitcherEl = null,
  screenSharerTabsEl = null,
  screenSwitcherHintEl = null,
  screenStageEl = null,
  screenVideoEl = null,
  screenAnnotationCanvasEl = null,
  screenPointersLayerEl = null,
  screenOverlayEl = null,
  screenOverlayTitleEl = null,
  screenOverlayDetailEl = null,
  screenOverlayReconnectBtnEl = null,
  screenShareBtnEl = null,
  screenAudioToggleLabelEl = null,
  screenAudioToggleEl = null,
  screenReconnectBtnEl = null,
  screenStopBtnEl = null,
  screenForceStopBtnEl = null,
  screenAnnotateOffEl = null,
  screenAnnotatePointerEl = null,
  screenAnnotateDrawEl = null,
  screenAnnotateHintEl = null,
  screenFsStatusPillEl = null,
  screenFsStatusLabelEl = null,
  screenFsToolbarEl = null,
  screenFsAnnotateOffEl = null,
  screenFsAnnotatePointerEl = null,
  screenFsAnnotateDrawEl = null,
  screenFsAnnotateHintEl = null,
  screenFsLockDividerEl = null,
  screenFsLockBadgeEl = null,
  screenFsLockTextEl = null,
  screenFsZoomOutBtnEl = null,
  screenFsZoomReadoutBtnEl = null,
  screenFsZoomInBtnEl = null,
  screenFsZoomResetBtnEl = null,
  screenFsExitBtnEl = null,
  screenAudioControlsEl = null,
  screenAudioMuteBtnEl = null,
  screenAudioStatusEl = null,
  screenAudioVolumeEl = null,
  screenAutoplayPromptEl = null,
  screenUnmuteBtnEl = null,
  screenZoomOutBtnEl = null,
  screenZoomResetBtnEl = null,
  screenZoomInBtnEl = null,
  screenFullscreenBtnEl = null,
  screenPipBtnEl = null,
  onSelectScreenShare = null,
  getScreenAnnotationMode = () => 'off',
  getScreenViewport = () => MEETING_SCREEN_DEFAULT_VIEWPORT,
  onResetScreenAnnotationMode = null,
  onScreenSessionChange = null,
  getScreenState = null,
  getPresenterLockState = () => ({ lock: null, isLockedByOther: false }),
  getActiveZone = () => null,
  setScreenExpanded = () => {},
  getSelfId = null,
  getIsRoomHost = null,
  announcer = null,
  focusWorld = null,
  t: translate = t,
} = {}) {
  const shell = { getActiveZone };
  let screenAudioMuted = false;
  let screenAudioVolume = 0.75;
  let screenAudioLastVolume = 0.75;
  let screenAutoplayBlocked = false;
  let lastScreenSessionKey = null;
  let lastScreenZoneId = null;
  let lastScreenRole = null;
  let lastScreenStatus = null;
  let lastScreenErrorReason = null;

  const screenSharerTablist = createDynamicTablistController({
    tablist: screenSharerTabsEl,
    controlsId: 'meeting-screen-stage',
    className: 'meeting-screen-sharer-tab target-min reflow-btn',
    datasetKey: 'sessionId',
    onSelect: (sessionId) => {
      onSelectScreenShare?.(sessionId);
    },
    getFallbackTargets: () => [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
    onFallback: focusWorld,
  });

  let wasScreenFullscreen = false;
  const screenFullscreenFocus = createFullscreenFocusController({
    getStage: () => screenStageEl,
    getToolbar: () => screenFsToolbarEl,
    getInitialFocusCandidates: () => [
      screenFsAnnotateOffEl,
      screenFsAnnotatePointerEl,
      screenFsAnnotateDrawEl,
      screenFsExitBtnEl,
    ],
    getDocument: () =>
      resolveDoc(
        screenStageEl,
        screenFsToolbarEl,
        screenFsExitBtnEl,
        screenFullscreenBtnEl,
        screenToggleEl,
      ),
  });

  function renderScreen(zone, { announce = true } = {}) {
    const screenDoc = resolveDoc(
      screenStageEl,
      screenToggleEl,
      screenBodyEl,
      screenVideoEl,
      screenShareBtnEl,
      screenAudioToggleEl,
      screenOverlayReconnectBtnEl,
      screenReconnectBtnEl,
      screenStopBtnEl,
      screenAudioMuteBtnEl,
      screenUnmuteBtnEl,
    );
    if (!zone) {
      screenFullscreenFocus.exit();
      wasScreenFullscreen = false;
      setScreenExpanded(false);
      screenAutoplayBlocked = false;
      if (lastScreenSessionKey !== null) {
        lastScreenSessionKey = null;
        onScreenSessionChange?.(null);
      }
      lastScreenZoneId = null;
      lastScreenRole = null;
      lastScreenStatus = null;
      lastScreenErrorReason = null;
      if (screenToggleEl?.dataset) screenToggleEl.dataset.screenState = 'idle';
      if (screenSummaryEl) {
        screenSummaryEl.textContent = translate('meeting.screenSummaryIdle');
        if (screenSummaryEl.dataset) screenSummaryEl.dataset.state = 'idle';
      }
      if (screenStageEl?.dataset) {
        screenStageEl.dataset.annotationMode = 'off';
        screenStageEl.dataset.zoomed = 'false';
        screenStageEl.dataset.panning = 'false';
      }
      if (screenStageEl) {
        preserveFocusAcrossUpdate(
          screenStageEl,
          () => {
            screenStageEl.removeAttribute?.('tabindex');
            screenStageEl.removeAttribute?.('role');
            screenStageEl.removeAttribute?.('aria-label');
          },
          {
            doc: screenDoc,
            candidates: [screenShareBtnEl, screenToggleEl],
            fallback: focusWorld,
          },
        );
      }
      if (screenFsStatusPillEl) screenFsStatusPillEl.hidden = true;
      if (screenFsStatusLabelEl) {
        screenFsStatusLabelEl.textContent = translate('meeting.screenFsLiveZoomStatus', {
          percent: 100,
        });
      }
      for (const btn of [
        screenZoomOutBtnEl,
        screenZoomResetBtnEl,
        screenZoomInBtnEl,
        screenFsZoomOutBtnEl,
        screenFsZoomReadoutBtnEl,
        screenFsZoomInBtnEl,
        screenFsZoomResetBtnEl,
      ]) {
        if (btn) btn.disabled = true;
      }
      if (screenZoomResetBtnEl) {
        screenZoomResetBtnEl.textContent = '100%';
        screenZoomResetBtnEl.setAttribute?.(
          'aria-label',
          translate('meeting.screenZoomResetAria', { percent: 100 }),
        );
      }
      if (screenFsZoomReadoutBtnEl) {
        screenFsZoomReadoutBtnEl.textContent = '100%';
        screenFsZoomReadoutBtnEl.setAttribute?.(
          'aria-label',
          translate('meeting.screenZoomResetAria', { percent: 100 }),
        );
      }
      if (screenOverlayReconnectBtnEl) screenOverlayReconnectBtnEl.hidden = true;
      if (screenReconnectBtnEl) screenReconnectBtnEl.hidden = true;
      if (screenVideoEl) {
        screenVideoEl.muted = true;
        if (screenVideoEl.srcObject !== null) {
          screenVideoEl.srcObject = null;
        }
      }
      for (const [mode, btn] of [
        ['off', screenAnnotateOffEl],
        ['pointer', screenAnnotatePointerEl],
        ['draw', screenAnnotateDrawEl],
        ['off', screenFsAnnotateOffEl],
        ['pointer', screenFsAnnotatePointerEl],
        ['draw', screenFsAnnotateDrawEl],
      ]) {
        if (!btn) continue;
        btn.setAttribute?.('aria-pressed', mode === 'off' ? 'true' : 'false');
        btn.disabled = true;
      }
      if (screenAnnotateHintEl) {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      }
      if (screenFsAnnotateHintEl) {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenFsAnnotateHintEl.dataset) screenFsAnnotateHintEl.dataset.state = 'default';
      }
      if (screenAnnotationCanvasEl) {
        preserveFocusAcrossUpdate(
          screenAnnotationCanvasEl,
          () => {
            screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'true');
            screenAnnotationCanvasEl.removeAttribute?.('tabindex');
            screenAnnotationCanvasEl.removeAttribute?.('role');
            screenAnnotationCanvasEl.removeAttribute?.('aria-label');
            screenAnnotationCanvasEl.removeAttribute?.('aria-describedby');
          },
          {
            doc: screenDoc,
            candidates: [screenShareBtnEl, screenToggleEl],
            fallback: focusWorld,
          },
        );
      }
      if (screenFsToolbarEl) screenFsToolbarEl.hidden = true;
      if (screenFsLockDividerEl) screenFsLockDividerEl.hidden = true;
      if (screenFsLockBadgeEl) screenFsLockBadgeEl.hidden = true;
      if (screenFsLockTextEl) screenFsLockTextEl.textContent = '';
      if (screenFsExitBtnEl) screenFsExitBtnEl.disabled = true;
      if (screenSwitcherEl) {
        setElementHidden(screenSwitcherEl, true, {
          doc: screenDoc,
          candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
          fallback: focusWorld,
        });
      }
      screenSharerTablist.clear({ doc: screenDoc, restoreFocus: true });
      if (screenSwitcherHintEl) screenSwitcherHintEl.textContent = '';
      if (screenAutoplayPromptEl) screenAutoplayPromptEl.hidden = true;
      if (screenAudioControlsEl) screenAudioControlsEl.hidden = true;
      if (screenAudioMuteBtnEl) screenAudioMuteBtnEl.disabled = true;
      if (screenAudioVolumeEl) screenAudioVolumeEl.disabled = true;
      return null;
    }
    const state = getScreenState?.(zone.id) ?? {
      role: 'idle',
      status: 'idle',
      spotId: null,
      sessionId: null,
      presenterName: '',
      stream: null,
      hasAudio: false,
      viewerCount: 0,
      fps: null,
      errorReason: null,
      isSupported: true,
      supportReason: 'ok',
    };
    const isForThisZone = !state.spotId || state.spotId === zone.id;
    const effectiveStatus = isForThisZone ? state.status : 'idle';
    const effectiveRole = isForThisZone ? state.role : 'idle';
    const effectiveStream = isForThisZone ? (state.stream ?? null) : null;
    const hasAudio = Boolean(isForThisZone && state.hasAudio);
    const shares = isForThisZone && Array.isArray(state.shares) ? state.shares : [];
    const selectedSessionId = isForThisZone
      ? (state.selectedSessionId ?? state.sessionId ?? null)
      : null;
    const isPresenting = Boolean(
      isForThisZone && (state.isPresenting ?? effectiveRole === 'presenter'),
    );
    const maxSharers =
      Number.isFinite(state.maxSharers) && state.maxSharers > 0
        ? state.maxSharers
        : MEETING_SCREEN_MAX_SHARERS;
    const isShareLimitReached = !isPresenting && shares.length >= maxSharers;
    const isStarting = effectiveRole === 'presenter' && effectiveStatus === 'starting';
    const isLive = effectiveStatus === 'live';
    const isConnecting = effectiveRole === 'viewer' && effectiveStatus === 'connecting';
    const isFailed = effectiveStatus === 'failed' || effectiveStatus === 'viewer_limit';
    const sessionKey = isLive ? `${zone.id}:${state.sessionId ?? ''}:${effectiveRole}` : null;
    if (sessionKey !== lastScreenSessionKey) {
      lastScreenSessionKey = sessionKey;
      screenAutoplayBlocked = false;
      onScreenSessionChange?.(sessionKey);
    }
    if (!hasAudio) {
      screenAutoplayBlocked = false;
    }
    const { lock, isLockedByOther } = getPresenterLockState(zone);
    const isHost = Boolean(getIsRoomHost?.());
    const canHostForceStop = Boolean(
      isHost && effectiveRole === 'viewer' && (isLive || isConnecting),
    );
    const hasAnyActiveShare = isLive || isConnecting || shares.length > 0;

    if (screenToggleEl?.dataset) {
      screenToggleEl.dataset.screenState = hasAnyActiveShare ? 'live' : 'idle';
    }
    if (screenSummaryEl) {
      screenSummaryEl.textContent = translate(
        hasAnyActiveShare ? 'meeting.screenSummaryLive' : 'meeting.screenSummaryIdle',
      );
      if (screenSummaryEl.dataset) {
        screenSummaryEl.dataset.state = hasAnyActiveShare ? 'live' : 'idle';
      }
    }

    const pillState = isLive
      ? 'live'
      : isStarting
        ? 'starting'
        : isConnecting
          ? 'connecting'
          : isFailed
            ? 'failed'
            : 'idle';
    const labelKey = isLive
      ? 'meeting.screenStatusLive'
      : isStarting
        ? 'meeting.screenStatusStarting'
        : isConnecting
          ? 'meeting.screenStatusConnecting'
          : isFailed
            ? 'meeting.screenStatusFailed'
            : 'meeting.screenStatusIdle';
    const pillLabelText =
      isLive && shares.length > 0
        ? translate('meeting.screenStatusLiveCount', { count: shares.length })
        : translate(labelKey);
    if (screenLivePillEl?.dataset) {
      screenLivePillEl.dataset.state = pillState;
    }

    if (screenSwitcherEl) {
      const showSwitcher = shares.length > 0;
      setElementHidden(screenSwitcherEl, !showSwitcher, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      if (showSwitcher && screenSharerTabsEl && typeof screenDoc?.createElement === 'function') {
        const selfId = getSelfId?.() ?? null;
        const tabEntries = shares.map((share) => {
          const rawName = share.presenterName || translate('meeting.presenterFallback');
          const isSelfShare = Boolean(selfId && share.presenterId === selfId);
          return {
            id: share.sessionId,
            label: isSelfShare
              ? translate('meeting.screenSharerSelfSuffix', { name: rawName })
              : rawName,
            selected: selectedSessionId === share.sessionId,
          };
        });
        screenSharerTablist.sync(tabEntries, {
          doc: screenDoc,
          fallbackTargets: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
          onFallback: focusWorld,
        });
      } else if (!showSwitcher && screenSharerTabsEl) {
        screenSharerTablist.clear({ doc: screenDoc, restoreFocus: true });
      }
      if (screenSwitcherHintEl) {
        if (!showSwitcher) {
          screenSwitcherHintEl.textContent = '';
          screenSwitcherHintEl.hidden = true;
        } else if (isPresenting) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherSharing');
          screenSwitcherHintEl.hidden = false;
        } else if (isShareLimitReached) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherFull', {
            max: maxSharers,
          });
          screenSwitcherHintEl.hidden = false;
        } else if (state.isSupported !== false) {
          screenSwitcherHintEl.textContent = translate('meeting.screenSwitcherCanShare');
          screenSwitcherHintEl.hidden = false;
        } else {
          screenSwitcherHintEl.textContent = '';
          screenSwitcherHintEl.hidden = true;
        }
      }
    }

    if (screenTelemetryEl) {
      if (isLive) {
        const displayFps =
          Number.isFinite(state.fps) && state.fps > 0 ? state.fps : MEETING_SCREEN_DEFAULT_FPS;
        if (effectiveRole === 'presenter') {
          screenTelemetryEl.textContent = translate(
            hasAudio ? 'meeting.screenTelemetryPresenterAudio' : 'meeting.screenTelemetryPresenter',
            {
              fps: displayFps,
              count: state.viewerCount ?? 0,
            },
          );
        } else {
          screenTelemetryEl.textContent = translate(
            hasAudio ? 'meeting.screenTelemetryDirectAudio' : 'meeting.screenTelemetryDirect',
            { fps: displayFps },
          );
        }
      } else {
        screenTelemetryEl.textContent = '';
      }
    }

    if (screenStageEl?.dataset) {
      screenStageEl.dataset.state = pillState;
    }

    const isViewer = effectiveRole === 'viewer';
    const clampedVolume = Math.min(1, Math.max(0, screenAudioVolume));
    const shouldPlayUnmuted = Boolean(
      isViewer &&
        isLive &&
        effectiveStream &&
        hasAudio &&
        !screenAudioMuted &&
        clampedVolume > 0 &&
        !screenAutoplayBlocked,
    );

    if (screenVideoEl) {
      if (effectiveStream && isLive) {
        const streamChanged = screenVideoEl.srcObject !== effectiveStream;
        const wasMuted = Boolean(screenVideoEl.muted);
        if (streamChanged) {
          screenVideoEl.srcObject = effectiveStream;
        }
        if (effectiveRole === 'presenter') {
          // Keep presenter preview strictly muted at all times to avoid acoustic echo.
          screenVideoEl.muted = true;
          if (streamChanged) {
            screenVideoEl.play?.().catch?.(() => {});
          }
        } else {
          screenVideoEl.volume = clampedVolume;
          screenVideoEl.muted = !shouldPlayUnmuted;
          if (shouldPlayUnmuted && (streamChanged || wasMuted)) {
            const playResult = screenVideoEl.play?.();
            if (playResult && typeof playResult.catch === 'function') {
              playResult.catch(() => {
                if (screenVideoEl.srcObject !== effectiveStream) return;
                screenAutoplayBlocked = true;
                screenVideoEl.muted = true;
                screenVideoEl.play?.().catch?.(() => {});
                renderScreen(shell.getActiveZone());
              });
            }
          } else if (streamChanged) {
            screenVideoEl.play?.().catch?.(() => {});
          }
        }
      } else {
        screenVideoEl.muted = true;
        if (screenVideoEl.srcObject !== null) {
          screenVideoEl.srcObject = null;
        }
      }
    }

    const showAutoplayPrompt = Boolean(
      isViewer && isLive && effectiveStream && hasAudio && screenAutoplayBlocked,
    );
    if (screenAutoplayPromptEl) {
      setElementHidden(screenAutoplayPromptEl, !showAutoplayPrompt, {
        doc: screenDoc,
        candidates: [screenAudioMuteBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const showOverlay = !isLive || !effectiveStream;
    if (screenOverlayEl) {
      screenOverlayEl.hidden = !showOverlay;
      if (screenOverlayEl.dataset) {
        screenOverlayEl.dataset.state = pillState;
      }
    }
    let overlayTitleText = '';
    let overlayDetailText = '';
    if (showOverlay) {
      overlayTitleText = translate('meeting.screenIdleTitle');
      overlayDetailText = translate('meeting.screenIdleDetail');
      if (isStarting) {
        overlayTitleText = translate('meeting.screenStartingTitle');
        overlayDetailText = translate('meeting.screenStartingDetail');
      } else if (isConnecting) {
        overlayTitleText = translate('meeting.screenConnectingTitle', {
          name:
            state.presenterName || lock?.presenterName || translate('meeting.presenterFallback'),
        });
        overlayDetailText = translate('meeting.screenConnectingDetail');
      } else if (isFailed) {
        const reason = state.errorReason;
        if (reason === 'insecure_origin') {
          overlayTitleText = translate('meeting.screenInsecureTitle');
          overlayDetailText = translate('meeting.screenInsecureDetail');
        } else if (reason === 'unsupported_browser') {
          overlayTitleText = translate('meeting.screenUnsupportedTitle');
          overlayDetailText = translate('meeting.screenUnsupportedDetail');
        } else if (reason === 'share_limit') {
          overlayTitleText = translate('meeting.screenShareLimitTitle');
          overlayDetailText = translate('meeting.screenShareLimitDetail', {
            max: maxSharers,
          });
        } else if (reason === 'presenter_locked') {
          overlayTitleText = translate('meeting.screenLockedTitle', {
            name: lock?.presenterName || translate('meeting.presenterFallback'),
          });
          overlayDetailText = translate('meeting.screenLockedDetail');
        } else if (reason === 'viewer_limit') {
          overlayTitleText = translate('meeting.screenViewerLimitTitle');
          overlayDetailText = translate('meeting.screenViewerLimitDetail', {
            max: MEETING_SCREEN_MAX_VIEWERS,
          });
        } else if (reason === 'connect_timeout') {
          overlayTitleText = translate('meeting.screenConnectTimeoutTitle');
          overlayDetailText = translate('meeting.screenConnectTimeoutDetail');
        } else if (reason === 'capture_failed') {
          overlayTitleText = translate('meeting.screenCaptureFailedTitle');
          overlayDetailText = translate('meeting.screenCaptureFailedDetail');
        } else if (reason === 'start_timeout') {
          overlayTitleText = translate('meeting.screenStartTimeoutTitle');
          overlayDetailText = translate('meeting.screenStartTimeoutDetail');
        } else if (reason === 'riding') {
          overlayTitleText = translate('meeting.screenRidingTitle');
          overlayDetailText = translate('meeting.screenRidingDetail');
        } else if (reason === 'afk') {
          overlayTitleText = translate('meeting.screenAfkTitle');
          overlayDetailText = translate('meeting.screenAfkDetail');
        } else if (reason === 'outside_spot') {
          overlayTitleText = translate('meeting.screenOutsideSpotTitle');
          overlayDetailText = translate('meeting.screenOutsideSpotDetail');
        } else if (reason === 'not_admitted') {
          overlayTitleText = translate('meeting.screenNotAdmittedTitle');
          overlayDetailText = translate('meeting.screenNotAdmittedDetail');
        } else if (reason === 'rate_limited') {
          overlayTitleText = translate('meeting.screenRateLimitedTitle');
          overlayDetailText = translate('meeting.screenRateLimitedDetail');
        } else if (reason === 'offline') {
          overlayTitleText = translate('meeting.screenOfflineTitle');
          overlayDetailText = translate('meeting.screenOfflineDetail');
        } else {
          overlayTitleText = translate('meeting.screenIceFailedTitle');
          overlayDetailText = translate('meeting.screenIceFailedDetail');
        }
      } else if (state.isSupported === false) {
        const isInsecure = state.supportReason === 'insecure_origin';
        overlayTitleText = translate(
          isInsecure ? 'meeting.screenInsecureTitle' : 'meeting.screenUnsupportedTitle',
        );
        overlayDetailText = translate(
          isInsecure ? 'meeting.screenInsecureDetail' : 'meeting.screenUnsupportedDetail',
        );
      }
      if (screenOverlayTitleEl) screenOverlayTitleEl.textContent = overlayTitleText;
      if (screenOverlayDetailEl) screenOverlayDetailEl.textContent = overlayDetailText;
    }

    const canReconnectViewer = Boolean(
      isViewer && isFailed && selectedSessionId && state.errorReason !== 'unsupported_browser',
    );
    const showOverlayReconnect = Boolean(
      screenOverlayReconnectBtnEl && showOverlay && canReconnectViewer,
    );
    const showToolbarReconnect = Boolean(canReconnectViewer && !showOverlayReconnect);
    if (screenOverlayReconnectBtnEl) {
      setElementHidden(screenOverlayReconnectBtnEl, !showOverlayReconnect, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const zoneChanged = zone.id !== lastScreenZoneId;
    if (zoneChanged) {
      lastScreenZoneId = zone.id;
      lastScreenRole = null;
      lastScreenStatus = null;
      lastScreenErrorReason = null;
    }
    const prevWasLocalPresenterLive = lastScreenRole === 'presenter' && lastScreenStatus === 'live';
    const isLocalPresenterLive = effectiveRole === 'presenter' && isLive;
    const effectiveErrorReason = isFailed
      ? (state.errorReason ?? (effectiveStatus === 'viewer_limit' ? 'viewer_limit' : 'ice_failed'))
      : null;
    const failureChanged =
      isFailed &&
      (lastScreenStatus !== effectiveStatus || lastScreenErrorReason !== effectiveErrorReason);
    const localStarted = !zoneChanged && !prevWasLocalPresenterLive && isLocalPresenterLive;
    const localStopped =
      !zoneChanged && prevWasLocalPresenterLive && !isLocalPresenterLive && !isFailed;

    lastScreenRole = effectiveRole;
    lastScreenStatus = effectiveStatus;
    lastScreenErrorReason = effectiveErrorReason;

    let screenAnnouncement = null;
    let screenPoliteness = 'polite';
    if (announce) {
      if (failureChanged) {
        screenPoliteness = 'assertive';
        screenAnnouncement = overlayDetailText
          ? `${overlayTitleText}. ${overlayDetailText}`
          : overlayTitleText;
      } else if (localStarted) {
        screenAnnouncement = translate('meeting.screenLocalStartedAnnounce');
      } else if (localStopped) {
        screenAnnouncement = translate('meeting.screenStoppedAnnounce');
      }
    }

    setInlineStatusState({
      statusEl: screenLiveLabelEl,
      message: pillLabelText,
      state: pillState,
      announcer,
      politeness: screenPoliteness,
      dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
      forceRepeat: Boolean(screenAnnouncement),
      announce: Boolean(screenAnnouncement),
      announcement: screenAnnouncement,
      toggleHidden: false,
    });

    const showStopBtn = isPresenting || canHostForceStop;
    const showForceStopBtn = Boolean(isPresenting && canHostForceStop);
    const showShareBtn = !isPresenting;
    const shareDisabled = state.isSupported === false || isShareLimitReached;
    if (screenShareBtnEl) {
      setElementHidden(screenShareBtnEl, !showShareBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(screenShareBtnEl, shareDisabled, {
        doc: screenDoc,
        candidates: [screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioToggleLabelEl) {
      setElementHidden(screenAudioToggleLabelEl, !showShareBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
      if (screenAudioToggleLabelEl.dataset) {
        screenAudioToggleLabelEl.dataset.disabled = shareDisabled ? 'true' : 'false';
      }
    }
    if (screenAudioToggleEl) {
      setElementDisabled(screenAudioToggleEl, shareDisabled, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenReconnectBtnEl) {
      setElementHidden(screenReconnectBtnEl, !showToolbarReconnect, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenStopBtnEl) {
      screenStopBtnEl.textContent = translate(
        canHostForceStop && !isPresenting
          ? 'meeting.screenHostForceStop'
          : 'meeting.screenShareStop',
      );
      setElementHidden(screenStopBtnEl, !showStopBtn, {
        doc: screenDoc,
        candidates: [screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenForceStopBtnEl) {
      setElementHidden(screenForceStopBtnEl, !showForceStopBtn, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const showViewerAudioControls = Boolean(isViewer && isLive);
    const viewerAudioEnabled = Boolean(showViewerAudioControls && hasAudio);
    const isEffectivelyMuted =
      !viewerAudioEnabled || screenAudioMuted || clampedVolume <= 0 || screenAutoplayBlocked;
    const volumePct = isEffectivelyMuted ? 0 : Math.round(clampedVolume * 100);
    if (screenAudioControlsEl) {
      setElementHidden(screenAudioControlsEl, !showViewerAudioControls, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioMuteBtnEl) {
      screenAudioMuteBtnEl.setAttribute('aria-pressed', isEffectivelyMuted ? 'true' : 'false');
      screenAudioMuteBtnEl.setAttribute(
        'aria-label',
        translate(
          isEffectivelyMuted ? 'meeting.screenAudioUnmuteAria' : 'meeting.screenAudioMuteAria',
        ),
      );
      setElementDisabled(screenAudioMuteBtnEl, !viewerAudioEnabled, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAudioStatusEl) {
      screenAudioStatusEl.textContent = translate(
        !hasAudio
          ? 'meeting.screenAudioNone'
          : isEffectivelyMuted
            ? 'meeting.screenAudioMuted'
            : 'meeting.screenAudioOn',
      );
    }
    if (screenAudioVolumeEl) {
      screenAudioVolumeEl.value = String(volumePct);
      screenAudioVolumeEl.setAttribute('aria-valuetext', `${volumePct}%`);
      screenAudioVolumeEl.style?.setProperty?.('--volume-pct', `${volumePct}%`);
      setElementDisabled(screenAudioVolumeEl, !viewerAudioEnabled, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }

    const hasActiveVideo = Boolean(isLive && effectiveStream);
    const isAnnotationLocked = Boolean(isLockedByOther);
    const canAnnotate = Boolean(hasActiveVideo && !isAnnotationLocked);
    let activeAnnotationMode = hasActiveVideo ? getScreenAnnotationMode?.() || 'off' : 'off';
    if (isAnnotationLocked && activeAnnotationMode !== 'off') {
      onResetScreenAnnotationMode?.({ emitHide: false, sync: false });
      activeAnnotationMode = 'off';
    }
    const presenterLockName = lock?.presenterName || translate('meeting.presenterFallback');
    const presenterLockLabel = lock
      ? translate('meeting.screenAnnotateLockedHint', { name: presenterLockName })
      : '';
    if (screenStageEl?.dataset) {
      screenStageEl.dataset.annotationMode = activeAnnotationMode;
    }
    for (const [mode, btn] of [
      ['off', screenAnnotateOffEl],
      ['pointer', screenAnnotatePointerEl],
      ['draw', screenAnnotateDrawEl],
      ['off', screenFsAnnotateOffEl],
      ['pointer', screenFsAnnotatePointerEl],
      ['draw', screenFsAnnotateDrawEl],
    ]) {
      if (!btn) continue;
      btn.setAttribute?.('aria-pressed', activeAnnotationMode === mode ? 'true' : 'false');
      setElementDisabled(btn, !canAnnotate, {
        doc: screenDoc,
        candidates: [screenFsExitBtnEl, screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenAnnotateHintEl) {
      if (isAnnotationLocked) {
        screenAnnotateHintEl.textContent = presenterLockLabel;
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'locked';
      } else if (activeAnnotationMode === 'pointer') {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotatePointerHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      } else {
        screenAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
        if (screenAnnotateHintEl.dataset) screenAnnotateHintEl.dataset.state = 'default';
      }
    }
    if (screenFsAnnotateHintEl) {
      if (!isAnnotationLocked && activeAnnotationMode === 'pointer') {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotatePointerHint');
      } else {
        screenFsAnnotateHintEl.textContent = translate('meeting.screenAnnotateFadeHint');
      }
      if (screenFsAnnotateHintEl.dataset) screenFsAnnotateHintEl.dataset.state = 'default';
    }
    const isFs = Boolean(
      screenDoc?.fullscreenElement && screenDoc.fullscreenElement === screenStageEl,
    );
    const wasFs = wasScreenFullscreen;
    wasScreenFullscreen = isFs;
    if (wasFs && !isFs) {
      screenFullscreenFocus.exit();
    }
    if (screenFsToolbarEl) {
      setElementHidden(screenFsToolbarEl, !isFs, {
        doc: screenDoc,
        candidates: [
          screenDoc?.activeElement === screenFsAnnotatePointerEl ? screenAnnotatePointerEl : null,
          screenFullscreenBtnEl,
          screenStopBtnEl,
          screenShareBtnEl,
          screenToggleEl,
        ],
        fallback: focusWorld,
      });
    }
    const viewport = hasActiveVideo
      ? (getScreenViewport?.() ?? MEETING_SCREEN_DEFAULT_VIEWPORT)
      : MEETING_SCREEN_DEFAULT_VIEWPORT;
    const zoomValue = Number.isFinite(viewport?.zoom) ? viewport.zoom : MEETING_SCREEN_ZOOM_MIN;
    const zoomPct = Math.round(zoomValue * 100);
    const zoomLabel = `${zoomPct}%`;
    const isZoomed = zoomValue > MEETING_SCREEN_ZOOM_MIN + 0.001;
    const isViewportModified =
      isZoomed || (viewport?.panX ?? 0) !== 0 || (viewport?.panY ?? 0) !== 0;
    const canZoomOut = Boolean(hasActiveVideo && zoomValue > MEETING_SCREEN_ZOOM_MIN + 0.001);
    const canZoomIn = Boolean(hasActiveVideo && zoomValue < MEETING_SCREEN_ZOOM_MAX - 0.001);
    const canZoomReset = Boolean(hasActiveVideo && isViewportModified);
    const zoomResetAria = translate('meeting.screenZoomResetAria', { percent: zoomPct });
    if (screenStageEl?.dataset) {
      screenStageEl.dataset.zoomed = isZoomed ? 'true' : 'false';
    }
    if (screenFsStatusPillEl) {
      screenFsStatusPillEl.hidden = !isFs || !hasActiveVideo;
    }
    if (screenFsStatusLabelEl) {
      screenFsStatusLabelEl.textContent = translate('meeting.screenFsLiveZoomStatus', {
        percent: zoomPct,
      });
    }
    if (screenZoomOutBtnEl) {
      setElementDisabled(screenZoomOutBtnEl, !canZoomOut, {
        doc: screenDoc,
        candidates: [screenZoomInBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenZoomResetBtnEl) {
      screenZoomResetBtnEl.textContent = zoomLabel;
      screenZoomResetBtnEl.setAttribute?.('aria-label', zoomResetAria);
      setElementDisabled(screenZoomResetBtnEl, !canZoomReset, {
        doc: screenDoc,
        candidates: [screenZoomInBtnEl, screenZoomOutBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenZoomInBtnEl) {
      setElementDisabled(screenZoomInBtnEl, !canZoomIn, {
        doc: screenDoc,
        candidates: [screenZoomOutBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenFsZoomOutBtnEl) {
      setElementDisabled(screenFsZoomOutBtnEl, !isFs || !canZoomOut, {
        doc: screenDoc,
        candidates: [screenFsZoomInBtnEl, screenFsExitBtnEl, screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenFsZoomReadoutBtnEl) {
      screenFsZoomReadoutBtnEl.textContent = zoomLabel;
      screenFsZoomReadoutBtnEl.setAttribute?.('aria-label', zoomResetAria);
      setElementDisabled(screenFsZoomReadoutBtnEl, !isFs || !canZoomReset, {
        doc: screenDoc,
        candidates: [
          screenFsZoomInBtnEl,
          screenFsZoomOutBtnEl,
          screenFsExitBtnEl,
          screenFullscreenBtnEl,
          screenToggleEl,
        ],
        fallback: focusWorld,
      });
    }
    if (screenFsZoomInBtnEl) {
      setElementDisabled(screenFsZoomInBtnEl, !isFs || !canZoomIn, {
        doc: screenDoc,
        candidates: [
          screenFsZoomOutBtnEl,
          screenFsExitBtnEl,
          screenFullscreenBtnEl,
          screenToggleEl,
        ],
        fallback: focusWorld,
      });
    }
    if (screenFsZoomResetBtnEl) {
      setElementDisabled(screenFsZoomResetBtnEl, !isFs || !canZoomReset, {
        doc: screenDoc,
        candidates: [
          screenFsZoomInBtnEl,
          screenFsZoomOutBtnEl,
          screenFsExitBtnEl,
          screenFullscreenBtnEl,
          screenToggleEl,
        ],
        fallback: focusWorld,
      });
    }
    const isPointerKeyboardInteractive = Boolean(canAnnotate && activeAnnotationMode === 'pointer');
    if (screenStageEl) {
      if (hasActiveVideo && !isPointerKeyboardInteractive) {
        screenStageEl.setAttribute?.('tabindex', '0');
        screenStageEl.setAttribute?.('role', 'region');
        screenStageEl.setAttribute?.('aria-label', translate('meeting.screenStageAria'));
      } else {
        preserveFocusAcrossUpdate(
          screenStageEl,
          () => {
            screenStageEl.removeAttribute?.('tabindex');
            screenStageEl.removeAttribute?.('role');
            screenStageEl.removeAttribute?.('aria-label');
          },
          {
            doc: screenDoc,
            candidates: isFs
              ? [
                  screenFsAnnotatePointerEl,
                  screenFsExitBtnEl,
                  screenFullscreenBtnEl,
                  screenToggleEl,
                ]
              : [screenAnnotatePointerEl, screenFullscreenBtnEl, screenShareBtnEl, screenToggleEl],
            fallback: focusWorld,
          },
        );
      }
    }
    if (screenAnnotationCanvasEl) {
      if (isPointerKeyboardInteractive) {
        const activeHintId =
          isFs && screenFsAnnotateHintEl
            ? screenFsAnnotateHintEl.id || 'meeting-screen-fs-annotate-hint'
            : screenAnnotateHintEl?.id || 'meeting-screen-annotate-hint';
        screenAnnotationCanvasEl.setAttribute?.('tabindex', '0');
        screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'false');
        screenAnnotationCanvasEl.setAttribute?.('role', 'img');
        screenAnnotationCanvasEl.setAttribute?.(
          'aria-label',
          translate('meeting.screenAnnotationCanvasAria'),
        );
        screenAnnotationCanvasEl.setAttribute?.('aria-describedby', activeHintId);
      } else {
        preserveFocusAcrossUpdate(
          screenAnnotationCanvasEl,
          () => {
            screenAnnotationCanvasEl.setAttribute?.('aria-hidden', 'true');
            screenAnnotationCanvasEl.removeAttribute?.('tabindex');
            screenAnnotationCanvasEl.removeAttribute?.('role');
            screenAnnotationCanvasEl.removeAttribute?.('aria-label');
            screenAnnotationCanvasEl.removeAttribute?.('aria-describedby');
          },
          {
            doc: screenDoc,
            candidates: isFs
              ? [
                  screenFsAnnotatePointerEl,
                  screenFsExitBtnEl,
                  screenAnnotatePointerEl,
                  screenFullscreenBtnEl,
                  screenStopBtnEl,
                  screenShareBtnEl,
                  screenToggleEl,
                ]
              : [
                  screenAnnotatePointerEl,
                  screenFullscreenBtnEl,
                  screenStopBtnEl,
                  screenShareBtnEl,
                  screenToggleEl,
                ],
            fallback: focusWorld,
          },
        );
      }
    }
    if (screenFsLockDividerEl) {
      screenFsLockDividerEl.hidden = !lock;
    }
    if (screenFsLockBadgeEl) {
      screenFsLockBadgeEl.hidden = !lock;
    }
    if (screenFsLockTextEl) {
      screenFsLockTextEl.textContent = presenterLockLabel;
    }
    if (screenFsExitBtnEl) {
      setElementDisabled(screenFsExitBtnEl, !isFs, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (screenFullscreenBtnEl) {
      const fsSupported = typeof screenStageEl?.requestFullscreen === 'function';
      screenFullscreenBtnEl.textContent = translate(
        isFs ? 'meeting.screenExitFullscreen' : 'meeting.screenFullscreen',
      );
      setElementDisabled(screenFullscreenBtnEl, !hasActiveVideo || !fsSupported, {
        doc: screenDoc,
        candidates: [screenStopBtnEl, screenShareBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    if (!wasFs && isFs) {
      screenFullscreenFocus.enter();
    } else if (wasFs && !isFs) {
      const activeEl = screenDoc?.activeElement ?? null;
      if (!activeEl || activeEl === screenDoc?.body) {
        focusElement(screenFullscreenBtnEl, { doc: screenDoc });
      }
    }
    if (screenPipBtnEl) {
      const pipSupported =
        Boolean(screenDoc?.pictureInPictureEnabled) &&
        typeof screenVideoEl?.requestPictureInPicture === 'function';
      const isPip = Boolean(
        screenDoc?.pictureInPictureElement && screenDoc.pictureInPictureElement === screenVideoEl,
      );
      screenPipBtnEl.textContent = translate(isPip ? 'meeting.screenExitPip' : 'meeting.screenPip');
      screenPipBtnEl.hidden = false;
      setElementDisabled(screenPipBtnEl, !hasActiveVideo || !pipSupported, {
        doc: screenDoc,
        candidates: [screenFullscreenBtnEl, screenToggleEl],
        fallback: focusWorld,
      });
    }
    return state;
  }

  function toggleScreenAudioMute() {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return;
    const state = getScreenState?.(activeZone.id) ?? null;
    if (state?.role !== 'viewer' || !state.hasAudio) return;
    if (screenAutoplayBlocked || screenAudioMuted || screenAudioVolume <= 0) {
      screenAutoplayBlocked = false;
      screenAudioMuted = false;
      if (screenAudioVolume <= 0) {
        screenAudioVolume = screenAudioLastVolume > 0 ? screenAudioLastVolume : 0.75;
      }
    } else {
      screenAudioLastVolume = screenAudioVolume;
      screenAudioMuted = true;
    }
    if (screenVideoEl) {
      screenVideoEl.volume = Math.min(1, Math.max(0, screenAudioVolume));
      screenVideoEl.muted = screenAudioMuted || screenAudioVolume <= 0;
      if (!screenVideoEl.muted) {
        screenVideoEl.play?.().catch?.(() => {});
      }
    }
    renderScreen(activeZone);
  }

  function setScreenAudioVolume(percent) {
    const activeZone = shell.getActiveZone();
    const numeric = Number(percent);
    if (!Number.isFinite(numeric)) return;
    const normalized = Math.min(1, Math.max(0, numeric / 100));
    screenAudioVolume = normalized;
    if (normalized > 0) {
      screenAudioLastVolume = normalized;
      screenAudioMuted = false;
      screenAutoplayBlocked = false;
    } else {
      screenAudioMuted = true;
    }
    if (activeZone) {
      const state = getScreenState?.(activeZone.id) ?? null;
      if (screenVideoEl && state?.role === 'viewer') {
        screenVideoEl.volume = normalized;
        screenVideoEl.muted = !state.hasAudio || screenAudioMuted || normalized <= 0;
        if (!screenVideoEl.muted) {
          screenVideoEl.play?.().catch?.(() => {});
        }
      }
      renderScreen(activeZone);
    }
  }

  function unmuteScreenAudioFromPrompt() {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return;
    const state = getScreenState?.(activeZone.id) ?? null;
    if (state?.role !== 'viewer' || !state.hasAudio) return;
    screenAutoplayBlocked = false;
    screenAudioMuted = false;
    if (screenAudioVolume <= 0) {
      screenAudioVolume = screenAudioLastVolume > 0 ? screenAudioLastVolume : 0.75;
    }
    if (screenVideoEl) {
      screenVideoEl.volume = Math.min(1, Math.max(0, screenAudioVolume));
      screenVideoEl.muted = false;
      screenVideoEl.play?.().catch?.(() => {});
    }
    renderScreen(activeZone);
  }

  function handleEscape() {
    if (getScreenAnnotationMode?.() && getScreenAnnotationMode() !== 'off') {
      onResetScreenAnnotationMode?.({ emitHide: true, sync: true });
      return true;
    }
    return false;
  }

  function resetCache() {
    lastScreenZoneId = null;
    lastScreenRole = null;
    lastScreenStatus = null;
    lastScreenErrorReason = null;
  }

  function bindElements(elements = {}) {
    if (elements.screenToggleEl !== undefined) screenToggleEl = elements.screenToggleEl;
    if (elements.screenBodyEl !== undefined) screenBodyEl = elements.screenBodyEl;
    if (elements.screenSummaryEl !== undefined) screenSummaryEl = elements.screenSummaryEl;
    if (elements.screenLivePillEl !== undefined) screenLivePillEl = elements.screenLivePillEl;
    if (elements.screenLiveLabelEl !== undefined) screenLiveLabelEl = elements.screenLiveLabelEl;
    if (elements.screenTelemetryEl !== undefined) screenTelemetryEl = elements.screenTelemetryEl;
    if (elements.screenSwitcherEl !== undefined) screenSwitcherEl = elements.screenSwitcherEl;
    if (elements.screenSharerTabsEl !== undefined) {
      screenSharerTabsEl = elements.screenSharerTabsEl;
      screenSharerTablist.setTablist(screenSharerTabsEl);
    }
    if (elements.screenSwitcherHintEl !== undefined) {
      screenSwitcherHintEl = elements.screenSwitcherHintEl;
    }
    if (elements.screenStageEl !== undefined) screenStageEl = elements.screenStageEl;
    if (elements.screenVideoEl !== undefined) screenVideoEl = elements.screenVideoEl;
    if (elements.screenAnnotationCanvasEl !== undefined) {
      screenAnnotationCanvasEl = elements.screenAnnotationCanvasEl;
    }
    if (elements.screenPointersLayerEl !== undefined) {
      screenPointersLayerEl = elements.screenPointersLayerEl;
    }
    if (elements.screenOverlayEl !== undefined) screenOverlayEl = elements.screenOverlayEl;
    if (elements.screenOverlayTitleEl !== undefined) {
      screenOverlayTitleEl = elements.screenOverlayTitleEl;
    }
    if (elements.screenOverlayDetailEl !== undefined) {
      screenOverlayDetailEl = elements.screenOverlayDetailEl;
    }
    if (elements.screenOverlayReconnectBtnEl !== undefined) {
      screenOverlayReconnectBtnEl = elements.screenOverlayReconnectBtnEl;
    }
    if (elements.screenShareBtnEl !== undefined) screenShareBtnEl = elements.screenShareBtnEl;
    if (elements.screenAudioToggleLabelEl !== undefined) {
      screenAudioToggleLabelEl = elements.screenAudioToggleLabelEl;
    }
    if (elements.screenAudioToggleEl !== undefined) {
      screenAudioToggleEl = elements.screenAudioToggleEl;
    }
    if (elements.screenReconnectBtnEl !== undefined) {
      screenReconnectBtnEl = elements.screenReconnectBtnEl;
    }
    if (elements.screenStopBtnEl !== undefined) screenStopBtnEl = elements.screenStopBtnEl;
    if (elements.screenForceStopBtnEl !== undefined) {
      screenForceStopBtnEl = elements.screenForceStopBtnEl;
    }
    if (elements.screenAnnotateOffEl !== undefined) {
      screenAnnotateOffEl = elements.screenAnnotateOffEl;
    }
    if (elements.screenAnnotatePointerEl !== undefined) {
      screenAnnotatePointerEl = elements.screenAnnotatePointerEl;
    }
    if (elements.screenAnnotateDrawEl !== undefined) {
      screenAnnotateDrawEl = elements.screenAnnotateDrawEl;
    }
    if (elements.screenAnnotateHintEl !== undefined) {
      screenAnnotateHintEl = elements.screenAnnotateHintEl;
    }
    if (elements.screenFsStatusPillEl !== undefined) {
      screenFsStatusPillEl = elements.screenFsStatusPillEl;
    }
    if (elements.screenFsStatusLabelEl !== undefined) {
      screenFsStatusLabelEl = elements.screenFsStatusLabelEl;
    }
    if (elements.screenFsToolbarEl !== undefined) screenFsToolbarEl = elements.screenFsToolbarEl;
    if (elements.screenFsAnnotateOffEl !== undefined) {
      screenFsAnnotateOffEl = elements.screenFsAnnotateOffEl;
    }
    if (elements.screenFsAnnotatePointerEl !== undefined) {
      screenFsAnnotatePointerEl = elements.screenFsAnnotatePointerEl;
    }
    if (elements.screenFsAnnotateDrawEl !== undefined) {
      screenFsAnnotateDrawEl = elements.screenFsAnnotateDrawEl;
    }
    if (elements.screenFsAnnotateHintEl !== undefined) {
      screenFsAnnotateHintEl = elements.screenFsAnnotateHintEl;
    }
    if (elements.screenFsLockDividerEl !== undefined) {
      screenFsLockDividerEl = elements.screenFsLockDividerEl;
    }
    if (elements.screenFsLockBadgeEl !== undefined) {
      screenFsLockBadgeEl = elements.screenFsLockBadgeEl;
    }
    if (elements.screenFsLockTextEl !== undefined) screenFsLockTextEl = elements.screenFsLockTextEl;
    if (elements.screenFsZoomOutBtnEl !== undefined) {
      screenFsZoomOutBtnEl = elements.screenFsZoomOutBtnEl;
    }
    if (elements.screenFsZoomReadoutBtnEl !== undefined) {
      screenFsZoomReadoutBtnEl = elements.screenFsZoomReadoutBtnEl;
    }
    if (elements.screenFsZoomInBtnEl !== undefined) {
      screenFsZoomInBtnEl = elements.screenFsZoomInBtnEl;
    }
    if (elements.screenFsZoomResetBtnEl !== undefined) {
      screenFsZoomResetBtnEl = elements.screenFsZoomResetBtnEl;
    }
    if (elements.screenFsExitBtnEl !== undefined) screenFsExitBtnEl = elements.screenFsExitBtnEl;
    if (elements.screenAudioControlsEl !== undefined) {
      screenAudioControlsEl = elements.screenAudioControlsEl;
    }
    if (elements.screenAudioMuteBtnEl !== undefined) {
      screenAudioMuteBtnEl = elements.screenAudioMuteBtnEl;
    }
    if (elements.screenAudioStatusEl !== undefined) {
      screenAudioStatusEl = elements.screenAudioStatusEl;
    }
    if (elements.screenAudioVolumeEl !== undefined) {
      screenAudioVolumeEl = elements.screenAudioVolumeEl;
    }
    if (elements.screenAutoplayPromptEl !== undefined) {
      screenAutoplayPromptEl = elements.screenAutoplayPromptEl;
    }
    if (elements.screenUnmuteBtnEl !== undefined) screenUnmuteBtnEl = elements.screenUnmuteBtnEl;
    if (elements.screenZoomOutBtnEl !== undefined) screenZoomOutBtnEl = elements.screenZoomOutBtnEl;
    if (elements.screenZoomResetBtnEl !== undefined) {
      screenZoomResetBtnEl = elements.screenZoomResetBtnEl;
    }
    if (elements.screenZoomInBtnEl !== undefined) screenZoomInBtnEl = elements.screenZoomInBtnEl;
    if (elements.screenFullscreenBtnEl !== undefined) {
      screenFullscreenBtnEl = elements.screenFullscreenBtnEl;
    }
    if (elements.screenPipBtnEl !== undefined) screenPipBtnEl = elements.screenPipBtnEl;
  }

  return {
    renderScreen,
    toggleScreenAudioMute,
    setScreenAudioVolume,
    unmuteScreenAudioFromPrompt,
    handleEscape,
    resetCache,
    bindElements,
  };
}

export function createMeetingScreenRuntimeTool({
  controller,
  getElementById = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null),
  applyStaticLocale = null,
  getActiveZone = () => null,
  getSelf = () => null,
  getOthers = () => null,
  getBlockedPeers = () => null,
  getQuietMode = () => false,
  getIsRoomHost = () => false,
  getIceServers = () => undefined,
  isSlideLockedByOther = () => false,
  triggerMeetingScreenAction = null,
  triggerMeetingScreenSignal = null,
  triggerMeetingScreenAnnotation = null,
  showToast = null,
  announcer = null,
  focusWorld = null,
  t: translate = t,
  nowFn = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  requestAnimationFrameFn = (fn) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : null,
  cancelAnimationFrameFn = (id) => {
    if (typeof cancelAnimationFrame === 'function' && id !== null) cancelAnimationFrame(id);
  },
} = {}) {
  const screenToggleEl = getElementById('meeting-screen-toggle');
  const screenBodyEl = getElementById('meeting-screen-body');
  const screenSummaryEl = getElementById('meeting-screen-summary');

  mountMeetingScreenBody(screenBodyEl, { getElementById, applyStaticLocale });

  const screenLivePillEl = getElementById('meeting-screen-live-pill');
  const screenLiveLabelEl = getElementById('meeting-screen-live-label');
  const screenTelemetryEl = getElementById('meeting-screen-telemetry');
  const screenSwitcherEl = getElementById('meeting-screen-switcher');
  const screenSharerTabsEl = getElementById('meeting-screen-sharer-tabs');
  const screenSwitcherHintEl = getElementById('meeting-screen-switcher-hint');
  const screenStageEl = getElementById('meeting-screen-stage');
  const screenVideoEl = getElementById('meeting-screen-video');
  const screenAnnotationCanvasEl = getElementById('meeting-screen-annotation-canvas');
  const screenPointersLayerEl = getElementById('meeting-screen-pointers-layer');
  const screenOverlayEl = getElementById('meeting-screen-overlay');
  const screenOverlayTitleEl = getElementById('meeting-screen-overlay-title');
  const screenOverlayDetailEl = getElementById('meeting-screen-overlay-detail');
  const screenOverlayReconnectBtnEl = getElementById('meeting-screen-overlay-reconnect-btn');
  const screenShareBtnEl = getElementById('meeting-screen-share-btn');
  const screenAudioToggleLabelEl = getElementById('meeting-screen-audio-toggle-label');
  const screenAudioToggleEl = getElementById('meeting-screen-audio-toggle');
  const screenReconnectBtnEl = getElementById('meeting-screen-reconnect-btn');
  const screenStopBtnEl = getElementById('meeting-screen-stop-btn');
  const screenForceStopBtnEl = getElementById('meeting-screen-force-stop-btn');
  const screenAnnotateOffEl = getElementById('meeting-screen-annotate-off');
  const screenAnnotatePointerEl = getElementById('meeting-screen-annotate-pointer');
  const screenAnnotateDrawEl = getElementById('meeting-screen-annotate-draw');
  const screenAnnotateHintEl = getElementById('meeting-screen-annotate-hint');
  const screenFsStatusPillEl = getElementById('meeting-screen-fs-status-pill');
  const screenFsStatusLabelEl = getElementById('meeting-screen-fs-status-label');
  const screenFsToolbarEl = getElementById('meeting-screen-fs-toolbar');
  const screenFsAnnotateOffEl = getElementById('meeting-screen-fs-annotate-off');
  const screenFsAnnotatePointerEl = getElementById('meeting-screen-fs-annotate-pointer');
  const screenFsAnnotateDrawEl = getElementById('meeting-screen-fs-annotate-draw');
  const screenFsAnnotateHintEl = getElementById('meeting-screen-fs-annotate-hint');
  const screenFsLockDividerEl = getElementById('meeting-screen-fs-lock-divider');
  const screenFsLockBadgeEl = getElementById('meeting-screen-fs-lock-badge');
  const screenFsLockTextEl = getElementById('meeting-screen-fs-lock-text');
  const screenFsZoomOutBtnEl = getElementById('meeting-screen-fs-zoom-out-btn');
  const screenFsZoomReadoutBtnEl = getElementById('meeting-screen-fs-zoom-readout-btn');
  const screenFsZoomInBtnEl = getElementById('meeting-screen-fs-zoom-in-btn');
  const screenFsZoomResetBtnEl = getElementById('meeting-screen-fs-zoom-reset-btn');
  const screenFsExitBtnEl = getElementById('meeting-screen-fs-exit-btn');
  const screenAudioControlsEl = getElementById('meeting-screen-audio-controls');
  const screenAudioMuteBtnEl = getElementById('meeting-screen-audio-mute-btn');
  const screenAudioStatusEl = getElementById('meeting-screen-audio-status');
  const screenAudioVolumeEl = getElementById('meeting-screen-audio-volume');
  const screenAutoplayPromptEl = getElementById('meeting-screen-autoplay-prompt');
  const screenUnmuteBtnEl = getElementById('meeting-screen-unmute-btn');
  const screenZoomOutBtnEl = getElementById('meeting-screen-zoom-out-btn');
  const screenZoomResetBtnEl = getElementById('meeting-screen-zoom-reset-btn');
  const screenZoomInBtnEl = getElementById('meeting-screen-zoom-in-btn');
  const screenFullscreenBtnEl = getElementById('meeting-screen-fullscreen-btn');
  const screenPipBtnEl = getElementById('meeting-screen-pip-btn');

  const screenAnnotationStore = createScreenAnnotationStore({
    nowFn,
    fadeMs: MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
    pointerIdleMs: MEETING_SCREEN_ANNOTATION_POINTER_IDLE_MS,
  });
  let screenAnnotationMode = 'off';
  let screenPointerSurface = null;
  let screenPanSurface = null;
  let screenViewport = { ...MEETING_SCREEN_DEFAULT_VIEWPORT };
  let activeScreenPan = null;
  let isSpacePanPressed = false;
  let screenAnnotationRafId = null;
  let screenAnnotationTimerId = null;
  let cachedScreenStageSize = null;
  let screenAnnotationCanvasDirty = true;
  let lastScreenAnnotationStrokeVersion = -1;
  let lastScreenPointerSentAt = -Infinity;
  let localScreenPointerVisible = false;
  let activeScreenPointer = null;
  let activeScreenStroke = null;
  let screenStrokeSeq = 0;

  function releaseScreenPointerCapture() {
    if (!activeScreenPointer) return;
    const { pointerId } = activeScreenPointer;
    activeScreenPointer = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        screenAnnotationCanvasEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
  }

  function getActiveScreenSession() {
    const activeZone = getActiveZone?.() ?? null;
    if (!activeZone) return null;
    const state = screenShare.getState();
    const isLive =
      state.status === 'live' || (state.role === 'presenter' && state.status === 'starting');
    if (!isLive || !state.stream || !state.sessionId) return null;
    if (state.spotId && state.spotId !== activeZone.id) return null;
    return { spotId: activeZone.id, sessionId: state.sessionId, state };
  }

  function invalidateScreenStageSizeCache() {
    cachedScreenStageSize = null;
    screenAnnotationCanvasDirty = true;
  }

  function refreshScreenStageSizeCache(entryRect = null) {
    const entryWidth = Number(entryRect?.width);
    const entryHeight = Number(entryRect?.height);
    if (
      Number.isFinite(entryWidth) &&
      entryWidth > 0 &&
      Number.isFinite(entryHeight) &&
      entryHeight > 0
    ) {
      if (
        !cachedScreenStageSize ||
        cachedScreenStageSize.width !== entryWidth ||
        cachedScreenStageSize.height !== entryHeight
      ) {
        cachedScreenStageSize = { width: entryWidth, height: entryHeight };
        screenAnnotationCanvasDirty = true;
      }
      return cachedScreenStageSize;
    }
    const rect = screenStageEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      if (
        !cachedScreenStageSize ||
        cachedScreenStageSize.width !== rect.width ||
        cachedScreenStageSize.height !== rect.height
      ) {
        cachedScreenStageSize = { width: rect.width, height: rect.height };
        screenAnnotationCanvasDirty = true;
      }
      return cachedScreenStageSize;
    }
    if (cachedScreenStageSize !== null) {
      cachedScreenStageSize = null;
      screenAnnotationCanvasDirty = true;
    }
    return null;
  }

  function applyScreenVideoTransform() {
    if (screenVideoEl?.style) {
      const nextTransform = formatScreenVideoTransform(screenViewport);
      if (screenVideoEl.style.transform !== nextTransform) {
        screenVideoEl.style.transform = nextTransform;
      }
    }
    if (screenStageEl?.dataset) {
      screenStageEl.dataset.zoomed =
        screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001 ? 'true' : 'false';
      screenStageEl.dataset.panning = activeScreenPan ? 'true' : 'false';
      screenStageEl.dataset.spacePan =
        isSpacePanPressed && screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001
          ? 'true'
          : 'false';
    }
  }

  function releaseScreenPanCapture() {
    if (!activeScreenPan) return;
    const { pointerId, captureEl } = activeScreenPan;
    activeScreenPan = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        captureEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
    applyScreenVideoTransform();
  }

  function setScreenViewport(nextViewport, { sync = true, render = true } = {}) {
    const size = cachedScreenStageSize ?? refreshScreenStageSizeCache();
    const clamped = clampScreenViewport(
      nextViewport,
      size?.width ?? 0,
      size?.height ?? 0,
      screenVideoEl?.videoWidth ?? 0,
      screenVideoEl?.videoHeight ?? 0,
    );
    const changed =
      clamped.zoom !== screenViewport.zoom ||
      clamped.panX !== screenViewport.panX ||
      clamped.panY !== screenViewport.panY;
    screenViewport = clamped;
    applyScreenVideoTransform();
    if (changed) {
      screenAnnotationCanvasDirty = true;
      if (sync) {
        controller?.syncScreen();
      }
      if (render) {
        renderScreenAnnotationsFrame(nowFn());
      }
    }
    return changed;
  }

  function resetScreenViewport({ sync = true, render = true } = {}) {
    releaseScreenPanCapture();
    isSpacePanPressed = false;
    return setScreenViewport(MEETING_SCREEN_DEFAULT_VIEWPORT, { sync, render });
  }

  function reclampScreenViewport({ sync = true, render = true } = {}) {
    return setScreenViewport(screenViewport, { sync, render });
  }

  function zoomScreenTo(nextZoom, { anchorX = null, anchorY = null } = {}) {
    if (!getActiveScreenSession()) return false;
    const size = cachedScreenStageSize ?? refreshScreenStageSizeCache();
    const next = computeAnchoredScreenViewport(
      screenViewport,
      nextZoom,
      anchorX,
      anchorY,
      size?.width ?? 0,
      size?.height ?? 0,
      screenVideoEl?.videoWidth ?? 0,
      screenVideoEl?.videoHeight ?? 0,
    );
    return setScreenViewport(next, { sync: true, render: true });
  }

  function zoomScreenBy(deltaZoom, { anchorX = null, anchorY = null } = {}) {
    return zoomScreenTo(screenViewport.zoom + deltaZoom, { anchorX, anchorY });
  }

  function panScreenBy(dx, dy) {
    if (!getActiveScreenSession() || screenViewport.zoom <= MEETING_SCREEN_ZOOM_MIN + 0.001) {
      return false;
    }
    return setScreenViewport(
      {
        zoom: screenViewport.zoom,
        panX: screenViewport.panX + dx,
        panY: screenViewport.panY + dy,
      },
      { sync: false, render: true },
    );
  }

  function getScreenVideoContentRect({ refresh = false } = {}) {
    const size =
      refresh || !cachedScreenStageSize ? refreshScreenStageSizeCache() : cachedScreenStageSize;
    if (!size || size.width <= 0 || size.height <= 0) {
      return { left: 0, top: 0, width: 0, height: 0 };
    }
    return computeVideoContentRect(
      size.width,
      size.height,
      screenVideoEl?.videoWidth ?? 0,
      screenVideoEl?.videoHeight ?? 0,
      screenViewport,
    );
  }

  function cancelScreenAnnotationFrame() {
    if (screenAnnotationRafId !== null) {
      cancelAnimationFrameFn?.(screenAnnotationRafId);
      screenAnnotationRafId = null;
    }
    if (screenAnnotationTimerId !== null) {
      clearTimeoutFn?.(screenAnnotationTimerId);
      screenAnnotationTimerId = null;
    }
  }

  function renderScreenAnnotationsFrame(now = nowFn()) {
    cancelScreenAnnotationFrame();
    const { hasActive, hasFadingStrokes, nextExpiryMs, pointers, strokes, strokeVersion } =
      screenAnnotationStore.prune(now);
    const contentRect = getScreenVideoContentRect();
    const stageRect = cachedScreenStageSize;
    const canvasDirty =
      screenAnnotationCanvasDirty ||
      hasFadingStrokes ||
      strokeVersion !== lastScreenAnnotationStrokeVersion;
    renderScreenAnnotationCanvas(screenAnnotationCanvasEl, strokes, contentRect, now, {
      fadeMs: MEETING_SCREEN_ANNOTATION_STROKE_FADE_MS,
      dirty: canvasDirty,
      strokeVersion,
      stageRect,
    });
    screenAnnotationCanvasDirty = false;
    lastScreenAnnotationStrokeVersion = strokeVersion;
    renderScreenPointersLayer(screenPointersLayerEl, pointers, contentRect, { stageRect });
    if (hasActive) {
      scheduleScreenAnnotationFrame({ hasFadingStrokes, nextExpiryMs });
    }
  }

  function scheduleScreenAnnotationFrame({ hasFadingStrokes = false, nextExpiryMs = null } = {}) {
    if (screenAnnotationRafId !== null || screenAnnotationTimerId !== null) return;
    if (hasFadingStrokes) {
      if (typeof requestAnimationFrameFn === 'function') {
        screenAnnotationRafId = requestAnimationFrameFn(() => {
          screenAnnotationRafId = null;
          renderScreenAnnotationsFrame(nowFn());
        });
      } else if (typeof setTimeoutFn === 'function') {
        screenAnnotationTimerId = setTimeoutFn(() => {
          screenAnnotationTimerId = null;
          renderScreenAnnotationsFrame(nowFn());
        }, 32);
      }
      return;
    }
    if (typeof setTimeoutFn === 'function' && Number.isFinite(nextExpiryMs) && nextExpiryMs > 0) {
      screenAnnotationTimerId = setTimeoutFn(() => {
        screenAnnotationTimerId = null;
        renderScreenAnnotationsFrame(nowFn());
      }, nextExpiryMs);
    }
  }

  function hideLocalScreenPointer({ emitHide = true, spotId = null, sessionId = null } = {}) {
    releaseScreenPointerCapture();
    const selfId = getSelf?.()?.id ?? null;
    const wasVisible = localScreenPointerVisible;
    localScreenPointerVisible = false;
    if (selfId) {
      screenAnnotationStore.hidePointer(selfId);
    }
    if (emitHide && wasVisible) {
      const active = getActiveScreenSession();
      const targetSpotId = spotId ?? active?.spotId ?? null;
      const targetSessionId = sessionId ?? active?.sessionId ?? null;
      if (targetSpotId && targetSessionId) {
        triggerMeetingScreenAnnotation?.(targetSpotId, {
          action: 'pointer_hide',
          sessionId: targetSessionId,
        });
      }
    }
    renderScreenAnnotationsFrame(nowFn());
  }

  function flushActiveScreenStroke({ final = false, emit = true } = {}) {
    if (!activeScreenStroke) return;
    const current = activeScreenStroke;
    const pointsToSend = current.pendingPoints.slice();
    const now = nowFn();
    if (pointsToSend.length > 0) {
      const lastPoint = pointsToSend[pointsToSend.length - 1];
      current.pendingPoints = final ? [] : [lastPoint];
      current.lastFlushAt = now;
      if (emit) {
        triggerMeetingScreenAnnotation?.(current.spotId, {
          action: 'stroke',
          sessionId: current.sessionId,
          strokeId: current.strokeId,
          final,
          stroke: {
            tool: 'pen',
            color: current.color,
            width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
            points: pointsToSend,
          },
        });
      }
    }
    if (final) {
      screenAnnotationStore.addStrokeSegment({
        id: current.strokeId,
        authorId: current.authorId,
        authorName: current.authorName,
        stroke: {
          color: current.color,
          width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
          points: current.lastPoint ? [current.lastPoint] : [],
        },
        final: true,
        now,
      });
      if (current.pointerId !== null && current.pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl?.releasePointerCapture?.(current.pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
      activeScreenStroke = null;
      renderScreenAnnotationsFrame(now);
    }
  }

  function clearScreenAnnotations({ resetMode = true, emitHide = false } = {}) {
    cancelScreenAnnotationFrame();
    releaseScreenPointerCapture();
    if (activeScreenStroke) {
      const { pointerId } = activeScreenStroke;
      activeScreenStroke = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
    }
    if (emitHide && localScreenPointerVisible) {
      const active = getActiveScreenSession();
      if (active) {
        triggerMeetingScreenAnnotation?.(active.spotId, {
          action: 'pointer_hide',
          sessionId: active.sessionId,
        });
      }
    }
    localScreenPointerVisible = false;
    lastScreenPointerSentAt = -Infinity;
    screenPointerSurface?.reset?.();
    if (resetMode) {
      screenAnnotationMode = 'off';
    }
    screenAnnotationStore.clear();
    renderScreenAnnotationsFrame(nowFn());
  }

  function setScreenAnnotationMode(
    nextMode,
    { emitHide = true, sync = true, announce = false, restoreFocus = false } = {},
  ) {
    const prevMode = screenAnnotationMode;
    const normalized = nextMode === 'pointer' || nextMode === 'draw' ? nextMode : 'off';
    const active = getActiveScreenSession();
    const lockedByOther = Boolean(active && isSlideLockedByOther(active.spotId));
    const targetMode = active && !lockedByOther ? normalized : 'off';
    if (prevMode === 'pointer' && targetMode !== 'pointer') {
      hideLocalScreenPointer({ emitHide: emitHide && !lockedByOther });
      screenPointerSurface?.reset?.();
    }
    if (prevMode === 'draw' && targetMode !== 'draw' && activeScreenStroke) {
      flushActiveScreenStroke({ final: true, emit: Boolean(active && !lockedByOther) });
    }
    screenAnnotationMode = targetMode;
    if (sync) {
      controller?.syncScreen();
    }
    if (restoreFocus && prevMode === 'pointer' && targetMode !== 'pointer') {
      const screenDoc = resolveDoc(
        screenStageEl,
        screenAnnotationCanvasEl,
        screenFsAnnotatePointerEl,
        screenAnnotatePointerEl,
      );
      const isFs = Boolean(
        screenDoc?.fullscreenElement && screenDoc.fullscreenElement === screenStageEl,
      );
      const preferredTarget = isFs ? screenFsAnnotatePointerEl : screenAnnotatePointerEl;
      if (preferredTarget && screenDoc?.activeElement !== preferredTarget) {
        const candidates = isFs
          ? [
              screenFsAnnotatePointerEl,
              screenAnnotatePointerEl,
              screenFsExitBtnEl,
              screenFullscreenBtnEl,
              screenStopBtnEl,
              screenShareBtnEl,
              screenToggleEl,
            ]
          : [
              screenAnnotatePointerEl,
              screenFullscreenBtnEl,
              screenStopBtnEl,
              screenShareBtnEl,
              screenToggleEl,
            ];
        for (const candidate of candidates) {
          if (focusElement(candidate, { doc: screenDoc })) {
            break;
          }
        }
      }
    }
    if (announce) {
      if (targetMode === 'pointer' && prevMode !== 'pointer') {
        announcer?.announcePolite?.(translate('meeting.screenPointerEnabledAnnounce'), {
          dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      } else if (prevMode === 'pointer' && targetMode !== 'pointer') {
        announcer?.announcePolite?.(translate('meeting.screenPointerDisabledAnnounce'), {
          dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    }
    renderScreenAnnotationsFrame(nowFn());
  }

  let suppressScreenStateAnnounce = false;
  const screenShare = createMeetingScreenShareController({
    getSelfId: () => getSelf?.()?.id ?? null,
    getActiveZoneId: () => getActiveZone?.()?.id ?? null,
    getIceServers: () => getIceServers?.(),
    sendScreenAction: (spotId, payload) => Boolean(triggerMeetingScreenAction?.(spotId, payload)),
    sendScreenSignal: (spotId, payload) => Boolean(triggerMeetingScreenSignal?.(spotId, payload)),
    onStateChange: () => {
      controller?.syncScreen(undefined, { announce: !suppressScreenStateAnnounce });
    },
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
  });

  const hudController = createMeetingScreenHudController({
    screenToggleEl,
    screenBodyEl,
    screenSummaryEl,
    screenLivePillEl,
    screenLiveLabelEl,
    screenTelemetryEl,
    screenSwitcherEl,
    screenSharerTabsEl,
    screenSwitcherHintEl,
    screenStageEl,
    screenVideoEl,
    screenAnnotationCanvasEl,
    screenPointersLayerEl,
    screenOverlayEl,
    screenOverlayTitleEl,
    screenOverlayDetailEl,
    screenOverlayReconnectBtnEl,
    screenShareBtnEl,
    screenAudioToggleLabelEl,
    screenAudioToggleEl,
    screenReconnectBtnEl,
    screenStopBtnEl,
    screenForceStopBtnEl,
    screenAnnotateOffEl,
    screenAnnotatePointerEl,
    screenAnnotateDrawEl,
    screenAnnotateHintEl,
    screenFsStatusPillEl,
    screenFsStatusLabelEl,
    screenFsToolbarEl,
    screenFsAnnotateOffEl,
    screenFsAnnotatePointerEl,
    screenFsAnnotateDrawEl,
    screenFsAnnotateHintEl,
    screenFsLockDividerEl,
    screenFsLockBadgeEl,
    screenFsLockTextEl,
    screenFsZoomOutBtnEl,
    screenFsZoomReadoutBtnEl,
    screenFsZoomInBtnEl,
    screenFsZoomResetBtnEl,
    screenFsExitBtnEl,
    screenAudioControlsEl,
    screenAudioMuteBtnEl,
    screenAudioStatusEl,
    screenAudioVolumeEl,
    screenAutoplayPromptEl,
    screenUnmuteBtnEl,
    screenZoomOutBtnEl,
    screenZoomResetBtnEl,
    screenZoomInBtnEl,
    screenFullscreenBtnEl,
    screenPipBtnEl,
    onSelectScreenShare: (sessionId) => screenShare.selectShare(sessionId),
    getScreenAnnotationMode: () => screenAnnotationMode,
    getScreenViewport: () => screenViewport,
    onResetScreenAnnotationMode: ({ emitHide = true, sync = true } = {}) => {
      setScreenAnnotationMode('off', {
        emitHide,
        sync,
        announce: emitHide && screenAnnotationMode === 'pointer',
        restoreFocus: emitHide,
      });
    },
    onScreenSessionChange: () => {
      resetScreenViewport({ sync: false, render: false });
      clearScreenAnnotations({ resetMode: true, emitHide: false });
    },
    getScreenState: () => screenShare.getState(),
    getPresenterLockState: (zone) => controller.getPresenterLockState(zone),
    getActiveZone: () => controller.getActiveZone(),
    setScreenExpanded: (expanded) => controller.setScreenExpanded(expanded),
    getSelfId: () => getSelf?.()?.id ?? null,
    getIsRoomHost: () => Boolean(getIsRoomHost?.()),
    announcer,
    focusWorld,
    t: translate,
  });

  controller.attachScreenHud(hudController);

  function wireListeners() {
    screenShareBtnEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const includeAudio = screenAudioToggleEl ? Boolean(screenAudioToggleEl.checked) : true;
      void screenShare.startShare(activeZone.id, { audio: includeAudio });
    });
    const handleScreenReconnectClick = () => {
      const state = screenShare.getState();
      screenShare.retryWatch(state.selectedSessionId ?? state.sessionId);
    };
    screenOverlayReconnectBtnEl?.addEventListener('click', handleScreenReconnectClick);
    screenReconnectBtnEl?.addEventListener('click', handleScreenReconnectClick);
    screenAudioMuteBtnEl?.addEventListener('click', () => {
      controller.toggleScreenAudioMute();
    });
    screenAudioVolumeEl?.addEventListener('input', (event) => {
      const rawValue = event?.target?.value ?? screenAudioVolumeEl.value;
      controller.setScreenAudioVolume(rawValue);
    });
    screenUnmuteBtnEl?.addEventListener('click', () => {
      controller.unmuteScreenAudioFromPrompt();
    });
    screenStopBtnEl?.addEventListener('click', () => {
      const state = screenShare.getState();
      if (state.isPresenting) {
        screenShare.stopShare({ emitStop: true });
      } else if (getIsRoomHost?.()) {
        const activeZone = getActiveZone();
        if (activeZone) {
          screenShare.forceStopRemote(activeZone.id, state.selectedSessionId ?? state.sessionId);
        }
      }
    });
    screenForceStopBtnEl?.addEventListener('click', () => {
      if (!getIsRoomHost?.()) return;
      const activeZone = getActiveZone();
      const state = screenShare.getState();
      if (activeZone && state.isViewingRemote) {
        screenShare.forceStopRemote(activeZone.id, state.selectedSessionId ?? state.sessionId);
      }
    });
    screenFullscreenBtnEl?.addEventListener('click', () => {
      const doc =
        screenStageEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenStageEl || !doc) return;
      if (doc.fullscreenElement === screenStageEl) {
        void Promise.resolve(doc.exitFullscreen?.()).catch(() => {});
      } else {
        void Promise.resolve(screenStageEl.requestFullscreen?.()).catch(() => {});
      }
    });
    screenFsExitBtnEl?.addEventListener('click', () => {
      const doc =
        screenStageEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenStageEl || !doc) return;
      if (doc.fullscreenElement === screenStageEl) {
        void Promise.resolve(doc.exitFullscreen?.()).catch(() => {});
      }
    });
    screenPipBtnEl?.addEventListener('click', () => {
      const doc =
        screenVideoEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (!screenVideoEl || !doc) return;
      if (doc.pictureInPictureElement === screenVideoEl) {
        void Promise.resolve(doc.exitPictureInPicture?.()).catch(() => {});
      } else {
        void Promise.resolve(screenVideoEl.requestPictureInPicture?.()).catch(() => {});
      }
    });
    for (const btn of [screenZoomOutBtnEl, screenFsZoomOutBtnEl]) {
      btn?.addEventListener?.('click', () => {
        zoomScreenBy(-MEETING_SCREEN_ZOOM_STEP);
      });
    }
    for (const btn of [screenZoomInBtnEl, screenFsZoomInBtnEl]) {
      btn?.addEventListener?.('click', () => {
        zoomScreenBy(MEETING_SCREEN_ZOOM_STEP);
      });
    }
    for (const btn of [screenZoomResetBtnEl, screenFsZoomReadoutBtnEl, screenFsZoomResetBtnEl]) {
      btn?.addEventListener?.('click', () => {
        resetScreenViewport({ sync: true, render: true });
      });
    }
    function isStageOverlayInteractiveTarget(target) {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          '.meeting-screen-fs-toolbar, .meeting-screen-autoplay-prompt, .meeting-screen-overlay, .meeting-screen-fs-status-pill, button, input, select, textarea, a',
        ),
      );
    }
    screenStageEl?.addEventListener?.(
      'wheel',
      (event) => {
        if (!getActiveScreenSession()) return;
        if (isStageOverlayInteractiveTarget(event.target)) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        const rawDeltaY = Number(event.deltaY);
        if (!Number.isFinite(rawDeltaY) || rawDeltaY === 0) return;
        const unitScale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
        const normalizedDelta = rawDeltaY * unitScale;
        const sensitivity = event.ctrlKey ? 0.01 : 0.0025;
        const factor = Math.exp(-normalizedDelta * sensitivity);
        const stageRect = screenStageEl.getBoundingClientRect?.() ?? null;
        const anchorX =
          stageRect && Number.isFinite(event.clientX) ? event.clientX - stageRect.left : null;
        const anchorY =
          stageRect && Number.isFinite(event.clientY) ? event.clientY - stageRect.top : null;
        zoomScreenTo(screenViewport.zoom * factor, { anchorX, anchorY });
      },
      { passive: false },
    );
    screenStageEl?.addEventListener?.('dblclick', (event) => {
      if (!getActiveScreenSession() || screenAnnotationMode !== 'off') return;
      if (isStageOverlayInteractiveTarget(event.target)) return;
      event.preventDefault?.();
      if (screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001) {
        resetScreenViewport({ sync: true, render: true });
        return;
      }
      const stageRect = screenStageEl.getBoundingClientRect?.() ?? null;
      const anchorX =
        stageRect && Number.isFinite(event.clientX) ? event.clientX - stageRect.left : null;
      const anchorY =
        stageRect && Number.isFinite(event.clientY) ? event.clientY - stageRect.top : null;
      zoomScreenTo(MEETING_SCREEN_ZOOM_DOUBLE_CLICK, { anchorX, anchorY });
    });
    function startScreenPanDrag(event, captureEl) {
      if (!getActiveScreenSession() || screenViewport.zoom <= MEETING_SCREEN_ZOOM_MIN + 0.001) {
        return false;
      }
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return false;
      event.preventDefault?.();
      const pointerId = event.pointerId ?? null;
      activeScreenPan = {
        pointerId,
        captureEl,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
      };
      if (pointerId !== null) {
        try {
          captureEl?.setPointerCapture?.(pointerId);
        } catch {
          // Ignore environments without pointer capture.
        }
      }
      applyScreenVideoTransform();
      return true;
    }
    function handleScreenPanMove(event) {
      if (!activeScreenPan) return false;
      if (
        activeScreenPan.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeScreenPan.pointerId
      ) {
        return false;
      }
      if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return true;
      const dx = event.clientX - activeScreenPan.lastClientX;
      const dy = event.clientY - activeScreenPan.lastClientY;
      activeScreenPan.lastClientX = event.clientX;
      activeScreenPan.lastClientY = event.clientY;
      if (dx !== 0 || dy !== 0) {
        panScreenBy(dx, dy);
      }
      return true;
    }
    function handleScreenPanEnd(event) {
      if (!activeScreenPan) return false;
      if (
        activeScreenPan.pointerId !== null &&
        event?.pointerId !== undefined &&
        event.pointerId !== activeScreenPan.pointerId
      ) {
        return false;
      }
      releaseScreenPanCapture();
      return true;
    }
    screenStageEl?.addEventListener?.('pointerdown', (event) => {
      if (activeScreenPan) return;
      if (isStageOverlayInteractiveTarget(event.target)) return;
      const isMiddleButton = event.button === 1;
      const isPrimaryButton = event.button === undefined || event.button === 0;
      const canPan =
        screenAnnotationMode === 'off'
          ? isPrimaryButton || isMiddleButton
          : isMiddleButton || (isSpacePanPressed && isPrimaryButton);
      if (!canPan) return;
      startScreenPanDrag(event, screenStageEl);
    });
    screenStageEl?.addEventListener?.('pointermove', (event) => {
      handleScreenPanMove(event);
    });
    screenStageEl?.addEventListener?.('pointerup', (event) => {
      handleScreenPanEnd(event);
    });
    screenStageEl?.addEventListener?.('pointercancel', (event) => {
      handleScreenPanEnd(event);
    });
    screenPanSurface = createKeyboard2DSurfaceController({
      panMode: () => screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001,
      panCoarseStep: 60,
      panFineStep: 15,
      isEnabled: () =>
        Boolean(getActiveScreenSession()) && screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001,
      allowActionKey: false,
      allowEscapeKey: false,
      onPan: ({ dx, dy, isHome }) => {
        if (isHome) {
          setScreenViewport(
            { zoom: screenViewport.zoom, panX: 0, panY: 0 },
            { sync: false, render: true },
          );
          return;
        }
        panScreenBy(-dx, -dy);
      },
    });
    function isTextOrButtonTarget(target) {
      const tag = typeof target?.tagName === 'string' ? target.tagName.toUpperCase() : '';
      return tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    }
    screenStageEl?.addEventListener?.('keydown', (event) => {
      if (!getActiveScreenSession()) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Tab') return;
      if (isTextOrButtonTarget(event.target)) return;
      if (event.key === ' ' && screenAnnotationMode !== 'off') {
        if (screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001) {
          event.preventDefault?.();
          if (!isSpacePanPressed) {
            isSpacePanPressed = true;
            applyScreenVideoTransform();
          }
        }
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault?.();
        event.stopPropagation?.();
        zoomScreenBy(MEETING_SCREEN_ZOOM_STEP);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault?.();
        event.stopPropagation?.();
        zoomScreenBy(-MEETING_SCREEN_ZOOM_STEP);
        return;
      }
      if (event.key === '0') {
        event.preventDefault?.();
        event.stopPropagation?.();
        resetScreenViewport({ sync: true, render: true });
        return;
      }
      if (screenAnnotationMode !== 'pointer') {
        screenPanSurface.handleKeyDown(event);
      }
    });
    screenStageEl?.addEventListener?.('keyup', (event) => {
      if (event.key === ' ' && isSpacePanPressed) {
        isSpacePanPressed = false;
        applyScreenVideoTransform();
      }
    });
    screenStageEl?.addEventListener?.('blur', () => {
      if (isSpacePanPressed) {
        isSpacePanPressed = false;
        applyScreenVideoTransform();
      }
    });
    screenStageEl?.ownerDocument?.addEventListener?.('fullscreenchange', () => {
      invalidateScreenStageSizeCache();
      reclampScreenViewport({ sync: false, render: false });
      controller.syncScreen();
      renderScreenAnnotationsFrame(nowFn());
    });
    screenVideoEl?.addEventListener?.('loadedmetadata', () => {
      invalidateScreenStageSizeCache();
      reclampScreenViewport({ sync: true, render: false });
      renderScreenAnnotationsFrame(nowFn());
    });
    screenVideoEl?.addEventListener?.('resize', () => {
      invalidateScreenStageSizeCache();
      reclampScreenViewport({ sync: true, render: false });
      renderScreenAnnotationsFrame(nowFn());
    });
    if (typeof ResizeObserver === 'function' && screenStageEl) {
      const observer = new ResizeObserver((entries) => {
        const entry = Array.isArray(entries) ? entries[entries.length - 1] : null;
        const boxSize = Array.isArray(entry?.borderBoxSize)
          ? entry.borderBoxSize[0]
          : entry?.borderBoxSize;
        const rect =
          boxSize && Number.isFinite(boxSize.inlineSize) && Number.isFinite(boxSize.blockSize)
            ? { width: boxSize.inlineSize, height: boxSize.blockSize }
            : (entry?.contentRect ?? null);
        refreshScreenStageSizeCache(rect);
        reclampScreenViewport({ sync: false, render: false });
        renderScreenAnnotationsFrame(nowFn());
      });
      observer.observe(screenStageEl);
    }
    for (const [mode, btn] of [
      ['off', screenAnnotateOffEl],
      ['pointer', screenAnnotatePointerEl],
      ['draw', screenAnnotateDrawEl],
      ['off', screenFsAnnotateOffEl],
      ['pointer', screenFsAnnotatePointerEl],
      ['draw', screenFsAnnotateDrawEl],
    ]) {
      btn?.addEventListener?.('click', () => {
        setScreenAnnotationMode(mode, { announce: true });
      });
    }
    function updateLocalScreenPointerCoords(rawX, rawY, { immediate = false } = {}) {
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return false;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return false;
      }
      const clampedX = Math.min(1, Math.max(0, Number.isFinite(rawX) ? rawX : 0.5));
      const clampedY = Math.min(1, Math.max(0, Number.isFinite(rawY) ? rawY : 0.5));
      const now = nowFn();
      const color = MEETING_SCREEN_ANNOTATION_DEFAULT_POINTER_COLOR;
      localScreenPointerVisible = true;
      screenAnnotationStore.setPointer({
        authorId: self.id,
        authorName: self.name || '',
        x: clampedX,
        y: clampedY,
        color,
        now,
      });
      renderScreenAnnotationsFrame(now);
      if (
        immediate ||
        now - lastScreenPointerSentAt >= MEETING_SCREEN_ANNOTATION_POINTER_THROTTLE_MS
      ) {
        lastScreenPointerSentAt = now;
        triggerMeetingScreenAnnotation?.(active.spotId, {
          action: 'pointer',
          sessionId: active.sessionId,
          x: clampedX,
          y: clampedY,
          color,
        });
      }
      return true;
    }
    function updateLocalScreenPointer(event, { immediate = false } = {}) {
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return false;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return false;
      }
      const stageRect = screenStageEl?.getBoundingClientRect?.();
      const coords = clientPointToVideoNormalized(
        event.clientX,
        event.clientY,
        stageRect,
        screenVideoEl?.videoWidth ?? 0,
        screenVideoEl?.videoHeight ?? 0,
        { clamp: false, viewport: screenViewport },
      );
      if (!coords) {
        if (localScreenPointerVisible) hideLocalScreenPointer({ emitHide: true });
        return false;
      }
      screenPointerSurface?.setPosition?.(coords.x, coords.y);
      return updateLocalScreenPointerCoords(coords.x, coords.y, { immediate });
    }
    screenPointerSurface = createKeyboard2DSurfaceController({
      initialX: 0.5,
      initialY: 0.5,
      isEnabled: () => {
        if (screenAnnotationMode !== 'pointer') return false;
        const active = getActiveScreenSession();
        if (!active || isSlideLockedByOther(active.spotId)) {
          setScreenAnnotationMode('off', { emitHide: false });
          return false;
        }
        return true;
      },
      allowActionKey: false,
      allowEscapeKey: true,
      onMove: ({ x, y }) => {
        updateLocalScreenPointerCoords(x, y, { immediate: false });
      },
      onEscape: () => {
        setScreenAnnotationMode('off', {
          emitHide: true,
          sync: true,
          announce: true,
          restoreFocus: true,
        });
      },
    });
    screenAnnotationCanvasEl?.addEventListener?.('keydown', (event) => {
      if (screenAnnotationMode !== 'pointer') return;
      screenPointerSurface.handleKeyDown(event);
    });
    screenAnnotationCanvasEl?.addEventListener?.('focus', () => {
      if (screenAnnotationMode !== 'pointer') return;
      if (activeScreenPointer) return;
      const pos = screenPointerSurface?.getPosition?.() ?? { x: 0.5, y: 0.5 };
      updateLocalScreenPointerCoords(pos.x, pos.y, { immediate: !localScreenPointerVisible });
    });
    screenAnnotationCanvasEl?.addEventListener?.('blur', () => {
      if (screenAnnotationMode === 'pointer' && !activeScreenPointer && localScreenPointerVisible) {
        hideLocalScreenPointer({ emitHide: true });
      }
    });
    screenAnnotationCanvasEl?.addEventListener?.('pointerdown', (event) => {
      if (
        (event.button === 1 ||
          (isSpacePanPressed && (event.button === undefined || event.button === 0))) &&
        screenViewport.zoom > MEETING_SCREEN_ZOOM_MIN + 0.001
      ) {
        startScreenPanDrag(event, screenAnnotationCanvasEl);
        event.stopPropagation?.();
        return;
      }
      if (event.button !== undefined && event.button !== 0) return;
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return;
      }
      if (screenAnnotationMode === 'pointer') {
        if (
          activeScreenPointer &&
          activeScreenPointer.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        const isNonMouse = Boolean(event.pointerType && event.pointerType !== 'mouse');
        if (isNonMouse) {
          event.preventDefault?.();
          const pointerId = event.pointerId ?? null;
          activeScreenPointer = { pointerId, pointerType: event.pointerType };
          if (pointerId !== null) {
            try {
              screenAnnotationCanvasEl.setPointerCapture?.(pointerId);
            } catch {
              // Ignore environments without pointer capture.
            }
          }
        }
        const shown = updateLocalScreenPointer(event, { immediate: true });
        if (!shown && isNonMouse) {
          releaseScreenPointerCapture();
        }
        return;
      }
      if (screenAnnotationMode !== 'draw') return;
      const stageRect = screenStageEl?.getBoundingClientRect?.();
      const coords = clientPointToVideoNormalized(
        event.clientX,
        event.clientY,
        stageRect,
        screenVideoEl?.videoWidth ?? 0,
        screenVideoEl?.videoHeight ?? 0,
        { clamp: false, viewport: screenViewport },
      );
      if (!coords) return;
      event.preventDefault?.();
      screenStrokeSeq += 1;
      const strokeId = `${self.id}-${screenStrokeSeq}`;
      const color = MEETING_SCREEN_ANNOTATION_DEFAULT_STROKE_COLOR;
      const point = [coords.x, coords.y];
      const now = nowFn();
      activeScreenStroke = {
        strokeId,
        spotId: active.spotId,
        sessionId: active.sessionId,
        authorId: self.id,
        authorName: self.name || '',
        color,
        pointerId: event.pointerId ?? null,
        pendingPoints: [point],
        lastPoint: point,
        lastFlushAt: now,
      };
      if (event.pointerId !== undefined) {
        try {
          screenAnnotationCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Ignore environments without pointer capture.
        }
      }
      screenAnnotationStore.addStrokeSegment({
        id: strokeId,
        authorId: self.id,
        authorName: self.name || '',
        stroke: {
          color,
          width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
          points: [point],
        },
        final: false,
        now,
      });
      renderScreenAnnotationsFrame(now);
    });
    screenAnnotationCanvasEl?.addEventListener?.('pointermove', (event) => {
      if (activeScreenPan) {
        handleScreenPanMove(event);
        return;
      }
      const active = getActiveScreenSession();
      const self = getSelf?.() ?? null;
      if (!active || !self?.id) return;
      if (isSlideLockedByOther(active.spotId)) {
        setScreenAnnotationMode('off', { emitHide: false });
        return;
      }
      if (screenAnnotationMode === 'pointer') {
        if (
          activeScreenPointer &&
          activeScreenPointer.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        updateLocalScreenPointer(event, { immediate: false });
        return;
      }
      if (screenAnnotationMode === 'draw' && activeScreenStroke) {
        if (
          activeScreenStroke.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeScreenStroke.pointerId
        ) {
          return;
        }
        const stageRect = screenStageEl?.getBoundingClientRect?.();
        const coords = clientPointToVideoNormalized(
          event.clientX,
          event.clientY,
          stageRect,
          screenVideoEl?.videoWidth ?? 0,
          screenVideoEl?.videoHeight ?? 0,
          { clamp: true, viewport: screenViewport },
        );
        if (!coords) return;
        const last = activeScreenStroke.lastPoint;
        if (last && Math.hypot(coords.x - last[0], coords.y - last[1]) < 0.002) return;
        const point = [coords.x, coords.y];
        const now = nowFn();
        activeScreenStroke.lastPoint = point;
        activeScreenStroke.pendingPoints.push(point);
        screenAnnotationStore.addStrokeSegment({
          id: activeScreenStroke.strokeId,
          authorId: activeScreenStroke.authorId,
          authorName: activeScreenStroke.authorName,
          stroke: {
            color: activeScreenStroke.color,
            width: MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
            points: [point],
          },
          final: false,
          now,
        });
        if (
          activeScreenStroke.pendingPoints.length >=
            MEETING_SCREEN_ANNOTATION_MAX_POINTS_PER_SEGMENT ||
          now - activeScreenStroke.lastFlushAt >= 80
        ) {
          flushActiveScreenStroke({ final: false, emit: true });
        }
        renderScreenAnnotationsFrame(now);
      }
    });
    const finishActiveScreenAnnotation = (event) => {
      if (handleScreenPanEnd(event)) {
        return;
      }
      if (activeScreenPointer) {
        if (
          activeScreenPointer.pointerId !== null &&
          event?.pointerId !== undefined &&
          event.pointerId !== activeScreenPointer.pointerId
        ) {
          return;
        }
        hideLocalScreenPointer({ emitHide: true });
        return;
      }
      if (
        screenAnnotationMode === 'pointer' &&
        event?.pointerType &&
        event.pointerType !== 'mouse' &&
        localScreenPointerVisible
      ) {
        hideLocalScreenPointer({ emitHide: true });
        return;
      }
      if (!activeScreenStroke) return;
      if (
        activeScreenStroke.pointerId !== null &&
        event?.pointerId !== undefined &&
        event.pointerId !== activeScreenStroke.pointerId
      ) {
        return;
      }
      flushActiveScreenStroke({ final: true, emit: Boolean(getActiveScreenSession()) });
    };
    screenAnnotationCanvasEl?.addEventListener?.('pointerup', finishActiveScreenAnnotation);
    screenAnnotationCanvasEl?.addEventListener?.('pointercancel', finishActiveScreenAnnotation);
    screenAnnotationCanvasEl?.addEventListener?.('pointerleave', () => {
      if (screenAnnotationMode === 'pointer' && !activeScreenPointer && localScreenPointerVisible) {
        hideLocalScreenPointer({ emitHide: true });
      }
    });
    screenVideoEl?.addEventListener?.('enterpictureinpicture', () => {
      controller.syncScreen();
    });
    screenVideoEl?.addEventListener?.('leavepictureinpicture', () => {
      controller.syncScreen();
    });
  }

  wireListeners();

  function hydrateWelcome(activeZoneId, rawScreens) {
    if (!activeZoneId || !rawScreens) return;
    suppressScreenStateAnnounce = true;
    try {
      screenShare.hydrateFromWelcome(activeZoneId, rawScreens);
    } finally {
      suppressScreenStateAnnounce = false;
    }
  }

  function applyPacket(packet, { allowFeedback = true, receivedAt = null } = {}) {
    const self = getSelf?.() ?? null;
    const others = getOthers?.() ?? null;
    const blockedPeers = getBlockedPeers?.() ?? null;
    const quietMode = Boolean(getQuietMode?.());
    const packetShowToast = allowFeedback ? showToast : null;
    const packetAnnouncer = allowFeedback ? announcer : null;
    switch (packet.type) {
      case 'meeting_screen': {
        const isSelfStart = Boolean(
          packet.action === 'start' && self?.id && packet.screen?.presenterId === self.id,
        );
        const shouldSuppressStateAnnounce =
          packet.action === 'stop' || (packet.action === 'start' && !isSelfStart);
        let handled = false;
        if (shouldSuppressStateAnnounce) {
          suppressScreenStateAnnounce = true;
        }
        try {
          handled = screenShare.handleScreenPacket(packet);
        } finally {
          if (shouldSuppressStateAnnounce) {
            suppressScreenStateAnnounce = false;
          }
        }
        const activeZoneId = getActiveZone()?.id ?? null;
        if (packet.action === 'start' && packet.spotId === activeZoneId) {
          const presenterId = packet.screen?.presenterId ?? null;
          const presenterName =
            packet.screen?.presenterName || translate('meeting.presenterFallback');
          const isSelfPresenter = Boolean(self?.id && presenterId === self.id);
          controller.syncScreen(packet.spotId, { autoExpand: true, announce: false });
          if (
            !isSelfPresenter &&
            allowFeedback &&
            !quietMode &&
            !blockedPeers?.has?.(presenterId)
          ) {
            packetShowToast?.(
              translate('toast.meetingTitle'),
              translate('meeting.screenStartedToast', { name: presenterName }),
              { announce: false },
            );
            packetAnnouncer?.announcePolite?.(
              translate('meeting.screenStartedAnnounce', { name: presenterName }),
              { dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY, forceRepeat: true },
            );
          }
        } else if (packet.action === 'stop' && packet.spotId === activeZoneId) {
          resetScreenViewport({ sync: false, render: false });
          clearScreenAnnotations({ resetMode: true, emitHide: false });
          controller.syncScreen(packet.spotId, { announce: false });
          if (allowFeedback && !quietMode) {
            const isSelfStop = Boolean(
              self?.id && packet.actorId === self.id && packet.reason !== 'host_stopped',
            );
            const detail =
              packet.reason === 'host_stopped'
                ? translate('meeting.screenHostStoppedToast')
                : packet.actorName
                  ? translate('meeting.screenStoppedToast', { name: packet.actorName })
                  : translate('meeting.screenStoppedAnnounce');
            packetShowToast?.(translate('toast.meetingTitle'), detail, { announce: false });
            if (!isSelfStop) {
              packetAnnouncer?.announcePolite?.(translate('meeting.screenStoppedAnnounce'), {
                dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
                forceRepeat: true,
              });
            }
          }
        } else if (
          packet.action === 'error' &&
          (!packet.spotId || packet.spotId === activeZoneId)
        ) {
          controller.syncScreen(packet.spotId || activeZoneId);
          if (packet.reason === 'share_limit' && allowFeedback && !quietMode) {
            packetShowToast?.(
              translate('toast.meetingTitle'),
              translate('meeting.screenShareLimitToast', {
                max: packet.maxSharers ?? MEETING_SCREEN_MAX_SHARERS,
              }),
              { announce: true },
            );
          }
        } else {
          if (packet.action === 'stop') {
            clearScreenAnnotations({ resetMode: true, emitHide: false });
          }
          controller.syncScreen(packet.spotId, { announce: false });
        }
        return handled;
      }
      case 'meeting_screen_signal':
        return screenShare.handleSignalPacket(packet);
      case 'meeting_screen_annotation': {
        const active = getActiveScreenSession();
        if (!active || packet.spotId !== active.spotId || packet.sessionId !== active.sessionId) {
          return false;
        }
        const authorId = typeof packet.authorId === 'string' ? packet.authorId : '';
        if (!authorId || blockedPeers?.has?.(authorId)) return false;
        const validated = validateMeetingScreenAnnotation(packet);
        if (!validated.ok) return false;
        const now = Number.isFinite(receivedAt) ? receivedAt : nowFn();
        const authorName = resolveMeetingActorName(packet.authorName, authorId, others, self);
        if (validated.action === 'pointer') {
          screenAnnotationStore.setPointer({
            authorId,
            authorName,
            x: validated.x,
            y: validated.y,
            color: validated.color,
            now,
          });
        } else if (validated.action === 'pointer_hide') {
          screenAnnotationStore.hidePointer(authorId);
        } else if (validated.action === 'stroke') {
          screenAnnotationStore.addStrokeSegment({
            id: validated.strokeId,
            authorId,
            authorName,
            stroke: validated.stroke,
            final: validated.final,
            now,
          });
        }
        renderScreenAnnotationsFrame(now);
        return true;
      }
      default:
        return false;
    }
  }

  function handleSelfAfk() {
    screenShare.stopShare({ emitStop: true });
  }

  function handlePeerBlocked(peerId) {
    const screenState = screenShare.getState();
    const wasViewingBlockedPeer = Boolean(
      peerId && screenState.role === 'viewer' && screenState.presenterId === peerId,
    );
    const tornDown = screenShare.handlePeerBlocked(peerId);
    if (wasViewingBlockedPeer && tornDown) {
      announcer?.announcePolite?.(translate('meeting.screenStoppedAnnounce'), {
        dedupeKey: MEETING_SCREEN_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }
    if (peerId && screenAnnotationStore.removeAuthor(peerId)) {
      renderScreenAnnotationsFrame(nowFn());
    }
  }

  function onZoneExit(prevZoneId) {
    resetScreenViewport({ sync: false, render: false });
    clearScreenAnnotations({ resetMode: true, emitHide: false });
    screenShare.handleZoneExit(prevZoneId);
  }

  function onCollapsePanels() {
    clearScreenAnnotations({ resetMode: true, emitHide: true });
  }

  function onPresenterLockedByOther(spotId) {
    if (screenAnnotationMode !== 'off' && getActiveZone()?.id === spotId) {
      setScreenAnnotationMode('off', { emitHide: false, sync: false });
    }
  }

  function reset() {
    resetScreenViewport({ sync: false, render: false });
    clearScreenAnnotations({ resetMode: true, emitHide: false });
    invalidateScreenStageSizeCache();
    screenShare.reset();
    screenPointerSurface?.reset?.();
  }

  return {
    hudController,
    hydrateWelcome,
    applyPacket,
    handleSelfAfk,
    handlePeerBlocked,
    onPresenterLockedByOther,
    onZoneExit,
    onCollapsePanels,
    reset,
  };
}
