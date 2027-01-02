import { syncToggleButton } from './audio-check-ui.js';
import { clampPhotoFov, PHOTO_FOV_DEFAULT } from './camera-settings.js';
import { setElementDisabled } from './focus.js';
import { mountTemplateNodes } from './hud-template-mount.js';
import { t } from './i18n-core.js';
import {
  clampPhotoZoom,
  formatPhotoZoom,
  fovToPhotoZoom,
  PHOTO_ZOOM_STEP,
  photoZoomToFov,
} from './photo-zoom.js';

export { clampPhotoZoom, formatPhotoZoom, fovToPhotoZoom, PHOTO_ZOOM_STEP, photoZoomToFov };

export function syncPhotoCaptureControls(
  {
    photoShutter = null,
    photoCopy = null,
    photoTimerToggle = null,
    photoToolsToggle = null,
    photoExit = null,
  } = {},
  { captureBlocked = false, countdownRunning = false } = {},
  { focusWorld = null, doc = null } = {},
) {
  const controlDoc =
    doc ??
    photoShutter?.ownerDocument ??
    photoCopy?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);
  const shutterDisabled = Boolean(captureBlocked);
  const copyDisabled = Boolean(captureBlocked || countdownRunning);

  if (photoShutter && !shutterDisabled) {
    setElementDisabled(photoShutter, false, { doc: controlDoc });
  }
  if (photoCopy && !copyDisabled) {
    setElementDisabled(photoCopy, false, { doc: controlDoc });
  }
  if (photoShutter && shutterDisabled) {
    setElementDisabled(photoShutter, true, {
      doc: controlDoc,
      candidates: [photoTimerToggle, photoToolsToggle, photoExit],
      fallback: focusWorld,
    });
  }
  if (photoCopy && copyDisabled) {
    setElementDisabled(photoCopy, true, {
      doc: controlDoc,
      candidates: [photoShutter, photoTimerToggle, photoExit],
      fallback: focusWorld,
    });
  }
}

export const PHOTO_SHELL_HTML = `<div id="photo-bar" class="photo-bar plaque" role="toolbar" aria-label="Photo mode controls" data-i18n-aria-label="photo.toolbarAria" hidden>
  <button id="photo-shutter" type="button" class="photo-btn photo-btn-shutter reflow-btn" aria-label="Shutter Space, take photo snapshot" data-i18n-aria-label="photo.shutterAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-photo"/></svg>
    <span id="photo-shutter-label" data-i18n="photo.shutter">Shutter</span>
    <kbd id="photo-shutter-key" class="photo-key-badge" aria-hidden="true">Space</kbd>
  </button>
  <button id="photo-move-toggle" type="button" class="photo-btn photo-move-toggle reflow-btn" aria-pressed="false" aria-label="Move, toggle touch movement controls" data-i18n-aria-label="photo.moveToggleAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-compass"/></svg>
    <span id="photo-move-label" data-i18n="photo.move">Move</span>
  </button>
  <button id="photo-tools-toggle" type="button" class="photo-btn photo-tools-toggle reflow-btn" aria-expanded="false" aria-controls="photo-tools-drawer" aria-label="Tools, toggle camera options drawer" data-i18n-aria-label="photo.toolsAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-sliders"/></svg>
    <span id="photo-tools-label" data-i18n="photo.tools">Tools</span>
  </button>
  <div id="photo-tools-drawer" class="photo-tools-drawer" data-open="false" role="group" aria-labelledby="photo-tools-label">
    <div class="photo-zoom-group">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
      <label class="photo-zoom-label" for="photo-zoom" data-i18n="photo.zoom">Zoom</label>
      <input id="photo-zoom" class="photo-zoom-slider" type="range" min="0.8" max="2.2" step="0.05" value="1.0" aria-valuetext="1.0x">
      <output id="photo-zoom-value" class="photo-zoom-value" for="photo-zoom">1.0x</output>
    </div>
    <div id="photo-pose-group" class="photo-pose-group" role="group" aria-label="Photo mode poses" data-i18n-aria-label="photo.posesAria">
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="wave" aria-label="Wave 1" data-i18n-aria-label="emote.waveAria" aria-keyshortcuts="1" data-i18n-title="emote.waveAria" title="Wave 1"><span aria-hidden="true">👋</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="clap" aria-label="Clap 2" data-i18n-aria-label="emote.clapAria" aria-keyshortcuts="2" data-i18n-title="emote.clapAria" title="Clap 2"><span aria-hidden="true">👏</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="cheer" aria-label="Cheer 3" data-i18n-aria-label="emote.cheerAria" aria-keyshortcuts="3" data-i18n-title="emote.cheerAria" title="Cheer 3"><span aria-hidden="true">🎉</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="heart" aria-label="Heart 4" data-i18n-aria-label="emote.heartAria" aria-keyshortcuts="4" data-i18n-title="emote.heartAria" title="Heart 4"><span aria-hidden="true">❤️</span></button>
      <button id="photo-dance-btn" type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="dance" aria-pressed="false" aria-label="Dance Z" data-i18n-aria-label="emote.danceAria" aria-keyshortcuts="z" data-i18n-title="emote.danceAria" title="Dance Z"><span aria-hidden="true">💃</span></button>
      <button type="button" class="photo-btn photo-emote-btn reflow-btn" data-emote="confetti" aria-label="Confetti 6" data-i18n-aria-label="emote.confettiAria" aria-keyshortcuts="6" data-i18n-title="emote.confettiAria" title="Confetti 6"><span aria-hidden="true">🎊</span></button>
      <button id="photo-raise-hand" type="button" class="photo-btn photo-emote-btn reflow-btn" data-action="raise-hand" aria-pressed="false" aria-label="Raise hand 5" data-i18n-aria-label="emote.raiseHandAria" aria-keyshortcuts="5" data-i18n-title="emote.raiseHandAria" title="Raise hand 5"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-hand"/></svg></button>
    </div>
    <button id="photo-timer-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-label="3s timer, toggle 3-second photo countdown" data-i18n-aria-label="photo.timerAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-timer"/></svg>
      <span id="photo-timer-label" data-i18n="photo.timer">3s timer</span>
    </button>
    <button id="photo-copy" type="button" class="photo-btn reflow-btn" aria-label="Copy photo to clipboard" data-i18n-aria-label="photo.copyAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-copy"/></svg>
      <span id="photo-copy-label" data-i18n="photo.copy">Copy</span>
    </button>
    <button id="photo-view-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-keyshortcuts="c" title="Third-person view (C)" data-i18n-title="hud.cameraThirdPersonTitle">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-camera-view"/></svg>
      <span id="photo-view-label" data-i18n="photo.thirdPerson">3rd person</span>
    </button>
    <button id="photo-selfie-toggle" type="button" class="photo-btn reflow-btn" aria-pressed="false" aria-label="Toggle selfie orbit camera" data-i18n-aria-label="photo.selfieOrbitAria">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-orbit"/></svg>
      <span id="photo-selfie-label" data-i18n="photo.selfieOrbit">Selfie Orbit</span>
    </button>
  </div>
  <button id="photo-exit" type="button" class="photo-btn reflow-btn" aria-label="Exit photo mode (Esc)" data-i18n-aria-label="photo.exitAria">
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
    <span id="photo-exit-label" data-i18n="photo.exit">Exit</span>
  </button>
</div>
<div id="photo-countdown" class="photo-countdown" hidden></div>
<div id="photo-flash" class="photo-flash" aria-hidden="true"></div>`;

export function mountPhotoShell(container = null, doc = document) {
  const photoRoot = mountTemplateNodes({
    container,
    containerId: 'app',
    fallbackToBody: true,
    existingId: 'photo-bar',
    html: PHOTO_SHELL_HTML,
    anchorId: 'webgl-notice',
    doc,
  });
  return {
    photoRoot,
    photoCountdown: doc.getElementById('photo-countdown'),
    photoFlash: doc.getElementById('photo-flash'),
  };
}

export function createHudPhotoController({
  doc = typeof document !== 'undefined' ? document : null,
  get,
  getLocale,
  applyStaticLocale,
  getSelf,
  getWorld,
  isRiding = () => false,
  getPhotoMode,
  setPhotoMode,
  getShutterKey = () => 'Space',
  getPhotoZoomFov = null,
  setPhotoZoomFov = null,
  photoModeController,
  overlayManager,
  loadPhotoModule,
  getAlebrijes,
  getSpottedAlebrijes,
  recordAlebrijeSighting,
  toggleCameraView,
  toggleSelfieOrbit,
  handleEmoteActionClick,
  showToast,
  announcer,
  focusWorld,
  releaseHudFocus,
  onSyncSettingsPhotoButton,
}) {
  const { photoRoot } = mountPhotoShell(null, doc);
  const photoBar = photoRoot;
  if (photoBar && getLocale() !== 'en') {
    applyStaticLocale(photoBar);
  }
  const photoShutter = get('photo-shutter');
  const photoShutterLabel = get('photo-shutter-label');
  const photoShutterKey = get('photo-shutter-key');
  const photoTimerToggle = get('photo-timer-toggle');
  const photoZoom = get('photo-zoom');
  const photoZoomValue = get('photo-zoom-value');
  const photoPoseGroup = get('photo-pose-group');
  const photoDanceBtn = get('photo-dance-btn');
  const photoRaiseHand = get('photo-raise-hand');
  const photoCopy = get('photo-copy');
  const photoViewToggle = get('photo-view-toggle');
  const photoViewLabel = get('photo-view-label');
  const photoSelfieToggle = get('photo-selfie-toggle');
  const photoMoveToggle = get('photo-move-toggle');
  const photoToolsToggle = get('photo-tools-toggle');
  const photoToolsDrawer = get('photo-tools-drawer');
  const photoExit = get('photo-exit');
  const photoCountdown = get('photo-countdown');
  const photoFlash = get('photo-flash');

  let photoMoveEnabled = false;
  let photoToolsOpen = false;
  let photoCapturing = false;
  let photoTimerEnabled = false;
  let photoZoomFov = PHOTO_FOV_DEFAULT;
  let photoCountdownTimer = null;
  let photoCaptureToken = 0;

  function syncPhotoZoomUI(fov = getPhotoZoomFov?.() ?? photoZoomFov) {
    const clamped = clampPhotoFov(fov);
    photoZoomFov = clamped;
    setPhotoZoomFov?.(clamped);
    const zoom = fovToPhotoZoom(clamped);
    const label = formatPhotoZoom(zoom);
    if (photoZoom) {
      photoZoom.value = String(zoom);
      photoZoom.setAttribute('aria-valuetext', label);
    }
    if (photoZoomValue) {
      photoZoomValue.textContent = label;
    }
  }

  function stepPhotoZoom(direction) {
    const self = getSelf();
    const photoMode = getPhotoMode();
    if (!self || !photoMode || (direction !== -1 && direction !== 1)) {
      return null;
    }
    const nextZoom = clampPhotoZoom(
      Math.round((fovToPhotoZoom(photoZoomFov) + direction * PHOTO_ZOOM_STEP) * 100) / 100,
    );
    const targetFov = photoZoomToFov(nextZoom);
    const world = getWorld();
    const nextFov = world ? world.setPhotoFov(targetFov) : targetFov;
    syncPhotoZoomUI(nextFov);
    const label = formatPhotoZoom(fovToPhotoZoom(nextFov));
    announcer.announcePolite(`${t('photo.zoom')} ${label}`, { dedupeKey: 'photo-zoom' });
    return nextFov;
  }

  function updatePhotoUI() {
    onSyncSettingsPhotoButton?.();
    if (!photoBar) return;
    const photoMode = getPhotoMode();
    const world = getWorld();
    photoBar.hidden = !photoMode;
    const countdownRunning = Boolean(photoCountdownTimer?.isRunning());
    const captureBlocked = photoCapturing || Boolean(world?.contextLost);
    syncPhotoCaptureControls(
      { photoShutter, photoCopy, photoTimerToggle, photoToolsToggle, photoExit },
      { captureBlocked, countdownRunning },
      { focusWorld, doc },
    );
    const shutterKey = typeof getShutterKey === 'function' ? getShutterKey() : 'Space';
    const useEnterShutter = shutterKey === 'Enter';
    if (photoShutter) {
      photoShutter.classList.toggle('is-cancelling', countdownRunning);
      photoShutter.setAttribute(
        'aria-label',
        countdownRunning
          ? t('photo.cancelCountdownAria')
          : t(useEnterShutter ? 'photo.shutterAriaEnter' : 'photo.shutterAria'),
      );
      photoShutter.setAttribute('aria-keyshortcuts', countdownRunning ? 'Escape' : shutterKey);
    }
    if (photoShutterLabel) {
      photoShutterLabel.textContent = countdownRunning
        ? t('photo.cancelCountdown')
        : t('photo.shutter');
    }
    if (photoShutterKey) {
      photoShutterKey.hidden = countdownRunning;
      photoShutterKey.textContent = shutterKey;
    }
    if (photoTimerToggle) {
      photoTimerToggle.setAttribute('aria-pressed', String(photoTimerEnabled));
    }
    if (photoMoveToggle) {
      photoMoveToggle.setAttribute('aria-pressed', String(photoMode && photoMoveEnabled));
    }
    const toolsOpen = photoMode && photoToolsOpen;
    if (photoToolsToggle) {
      photoToolsToggle.setAttribute('aria-expanded', String(toolsOpen));
    }
    if (photoToolsDrawer) {
      photoToolsDrawer.dataset.open = String(toolsOpen);
    }
    syncPhotoZoomUI();
  }

  function syncCameraUI() {
    const world = getWorld();
    const mode = world?.cameraMode ?? 'first-person';
    const isThird = mode === 'third-person';
    const title = t('hud.cameraThirdPersonTitle');
    if (photoViewToggle) {
      syncToggleButton(photoViewToggle, {
        pressed: isThird,
        label: t('photo.thirdPerson'),
        labelEl: photoViewLabel,
        title,
        ariaLabel: null,
      });
    }
    const selfie = Boolean(world?.selfieOrbit);
    if (photoSelfieToggle) {
      photoSelfieToggle.setAttribute('aria-pressed', String(selfie));
      photoSelfieToggle.title = t('photo.selfieOrbitAria');
    }
  }

  function syncRaiseHandUI(raised, aria) {
    if (photoRaiseHand) {
      syncToggleButton(photoRaiseHand, {
        pressed: raised,
        ariaLabel: aria,
        title: aria,
      });
    }
  }

  function syncDanceUI(dancing, aria) {
    if (photoDanceBtn) {
      syncToggleButton(photoDanceBtn, {
        pressed: dancing,
        ariaLabel: aria,
        title: aria,
      });
    }
  }

  function triggerPhotoFlash() {
    if (!photoFlash) return;
    photoFlash.classList.remove('is-flashing');
    // Force reflow so rapid captures retrigger the CSS animation cleanly.
    void photoFlash.offsetWidth;
    photoFlash.classList.add('is-flashing');
  }

  function hidePhotoCountdown() {
    announcer.resetKey('photo-countdown');
    if (!photoCountdown) return;
    photoCountdown.hidden = true;
    photoCountdown.textContent = '';
  }

  function cancelPhotoCountdown({ notify = false } = {}) {
    photoCaptureToken += 1;
    const cancelled = Boolean(photoCountdownTimer?.cancel('cancelled'));
    hidePhotoCountdown();
    if (cancelled) {
      updatePhotoUI();
      if (notify) {
        showToast(t('photo.countdownCancelledTitle'), t('photo.countdownCancelledDetail'));
      }
    }
    return cancelled;
  }

  async function capturePhotoNow(mode = 'download') {
    const self = getSelf();
    const world = getWorld();
    if (!self || !world || photoCapturing) return;
    if (world.contextLost) {
      showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
      return;
    }
    photoCapturing = true;
    updatePhotoUI();
    try {
      let photoMod;
      try {
        photoMod = await loadPhotoModule();
      } catch (error) {
        console.error('Could not load photo module:', error);
        showToast(t('photo.errorTitle'), t('photo.errorLoadDetail'));
        return;
      }
      const { copyOrDownloadPhotoBlob, downloadPhotoBlob, formatPhotoFilename } = photoMod;
      let blob;
      try {
        blob = await world.captureFrame();
      } catch (error) {
        console.error('Could not capture photo frame:', error);
        showToast(
          t('photo.errorTitle'),
          world.contextLost ? t('photo.errorContextLost') : t('photo.errorFailed'),
        );
        return;
      }
      if (!blob || blob.size === 0) {
        showToast(
          t('photo.errorTitle'),
          world.contextLost ? t('photo.errorContextLost') : t('photo.errorFailed'),
        );
        return;
      }
      triggerPhotoFlash();
      let sightingRecord = null;
      const alebrijes = getAlebrijes();
      const spottedAlebrijes = getSpottedAlebrijes();
      if (
        self &&
        spottedAlebrijes.size < alebrijes.length &&
        typeof world.alebrijes?.querySighting === 'function'
      ) {
        const camPose = world.getCameraSightingPose?.();
        const viewX = camPose?.x ?? self.x;
        const viewNorth = camPose?.north ?? self.north;
        const viewFloor = camPose?.floor ?? self.floor;
        const viewYaw = camPose?.yaw ?? world.yaw;
        const viewPitch = camPose?.pitch ?? world.pitch;
        const sighting = world.alebrijes.querySighting({
          x: viewX,
          north: viewNorth,
          floor: viewFloor,
          viewerX: self.x,
          viewerNorth: self.north,
          viewerFloor: self.floor,
          enclosed: typeof isRiding === 'function' && isRiding() ? false : undefined,
          yaw: viewYaw,
          pitch: viewPitch,
          minCosAngle: camPose?.minCosAngle,
          spottedIds: spottedAlebrijes,
          requireLook: true,
        });
        sightingRecord = recordAlebrijeSighting(sighting, {
          x: viewX,
          north: viewNorth,
          yaw: viewYaw,
          celebratePos: self,
          showSpottedToast: false,
          deferComplete: true,
        });
      }
      const spottedAlebrije = sightingRecord?.spotted ?? null;
      const filename = formatPhotoFilename(new Date());
      if (mode === 'copy') {
        const result = await copyOrDownloadPhotoBlob(blob, {
          filename,
          downloadBlob: downloadPhotoBlob,
        });
        if (result.method === 'clipboard') {
          showToast(
            t('photo.copiedTitle'),
            spottedAlebrije
              ? t('photo.copiedAlebrijeDetail', spottedAlebrije)
              : t('photo.copiedDetail'),
          );
        } else {
          showToast(
            t('photo.copyFallbackTitle'),
            spottedAlebrije
              ? t('photo.copyFallbackAlebrijeDetail', { filename, ...spottedAlebrije })
              : t('photo.copyFallbackDetail', { filename }),
          );
        }
        sightingRecord?.finish();
        return;
      }
      downloadPhotoBlob(blob, filename);
      showToast(
        t('photo.savedTitle'),
        spottedAlebrije
          ? t('photo.savedAlebrijeDetail', { filename, ...spottedAlebrije })
          : t('photo.savedDetail', { filename }),
      );
      sightingRecord?.finish();
    } finally {
      photoCapturing = false;
      updatePhotoUI();
    }
  }

  async function takePhoto(mode = 'download') {
    const self = getSelf();
    const world = getWorld();
    if (!self || !world || photoCapturing || photoCountdownTimer?.isRunning()) return;
    if (world.contextLost) {
      showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
      return;
    }
    if (photoTimerEnabled) {
      const token = ++photoCaptureToken;
      let photoMod;
      try {
        photoMod = await loadPhotoModule();
      } catch (error) {
        console.error('Could not load photo module:', error);
        if (token === photoCaptureToken && getSelf() && getPhotoMode()) {
          showToast(t('photo.errorTitle'), t('photo.errorLoadDetail'));
        }
        return;
      }
      const currentSelf = getSelf();
      const currentWorld = getWorld();
      if (
        token !== photoCaptureToken ||
        !currentSelf ||
        !currentWorld ||
        currentWorld.contextLost ||
        !getPhotoMode()
      ) {
        return;
      }
      const { createPhotoCountdown } = photoMod;
      overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
      photoCountdownTimer ??= createPhotoCountdown();
      photoCountdownTimer.start({
        onTick: (remaining) => {
          const text = String(remaining);
          if (photoCountdown) {
            photoCountdown.textContent = text;
            photoCountdown.hidden = false;
          }
          announcer.announceAssertive(text, {
            dedupeKey: 'photo-countdown',
            forceRepeat: true,
          });
        },
        onComplete: () => {
          hidePhotoCountdown();
          updatePhotoUI();
          void capturePhotoNow(mode);
        },
        onCancel: () => {
          hidePhotoCountdown();
        },
      });
      updatePhotoUI();
      return;
    }
    await capturePhotoNow(mode);
  }

  photoModeController.setElements({
    photoBar,
    primaryFocus: photoShutter,
    fallbackFocus: [
      photoToolsToggle,
      photoTimerToggle,
      photoCopy,
      photoViewToggle,
      photoSelfieToggle,
      photoExit,
    ],
  });

  overlayManager.register('photo-tools', {
    element: photoToolsDrawer,
    trigger: photoToolsToggle,
    isOpen: () => Boolean(getPhotoMode() && photoToolsOpen),
    open: () => {
      if (!getPhotoMode()) return;
      photoToolsOpen = true;
      if (photoMoveEnabled) {
        photoMoveEnabled = false;
        doc?.body?.classList.toggle('photo-mode-move', false);
      }
      updatePhotoUI();
    },
    close: () => {
      photoToolsOpen = false;
      updatePhotoUI();
    },
  });

  photoShutter?.addEventListener('click', (event) => {
    if (photoCountdownTimer?.isRunning()) {
      cancelPhotoCountdown({ notify: true });
    } else {
      void takePhoto('download');
    }
    releaseHudFocus(event);
  });
  photoTimerToggle?.addEventListener('click', (event) => {
    photoTimerEnabled = !photoTimerEnabled;
    if (!photoTimerEnabled && photoCountdownTimer?.isRunning()) {
      cancelPhotoCountdown({ notify: true });
    }
    updatePhotoUI();
    releaseHudFocus(event);
  });
  photoZoom?.addEventListener('input', () => {
    const targetFov = photoZoomToFov(Number(photoZoom.value));
    const world = getWorld();
    const nextFov = world ? world.setPhotoFov(targetFov) : targetFov;
    syncPhotoZoomUI(nextFov);
  });
  photoCopy?.addEventListener('click', (event) => {
    void takePhoto('copy');
    releaseHudFocus(event);
  });
  photoViewToggle?.addEventListener('click', (event) => {
    toggleCameraView();
    releaseHudFocus(event);
  });
  photoSelfieToggle?.addEventListener('click', (event) => {
    toggleSelfieOrbit();
    releaseHudFocus(event);
  });
  photoPoseGroup?.addEventListener('click', handleEmoteActionClick);
  photoMoveToggle?.addEventListener('click', (event) => {
    photoMoveEnabled = !photoMoveEnabled;
    if (photoMoveEnabled) {
      overlayManager.close('photo-tools', { reason: 'mutual-exclusion', restoreFocus: false });
    }
    doc?.body?.classList.toggle('photo-mode-move', getPhotoMode() && photoMoveEnabled);
    updatePhotoUI();
    releaseHudFocus(event);
  });
  photoToolsToggle?.addEventListener('click', (event) => {
    if (!getPhotoMode()) return;
    const reason = event.detail === 0 ? 'keyboard' : 'pointer';
    overlayManager.toggle('photo-tools', { reason, opener: photoToolsToggle });
    releaseHudFocus(event);
  });
  photoExit?.addEventListener('click', (event) => {
    const reason = event.detail === 0 ? 'keyboard' : 'pointer';
    setPhotoMode(false, { reason });
  });

  return {
    getPhotoBar: () => photoBar,
    getPhotoPoseGroup: () => photoPoseGroup,
    getPhotoZoomFov: () => photoZoomFov,
    isMoveEnabled: () => photoMoveEnabled,
    isCountdownRunning: () => Boolean(photoCountdownTimer?.isRunning()),
    resetToolsOpen: () => {
      photoToolsOpen = false;
    },
    resetForExit: () => {
      cancelPhotoCountdown();
      photoMoveEnabled = false;
      photoToolsOpen = false;
      photoZoomFov = PHOTO_FOV_DEFAULT;
      syncPhotoZoomUI(PHOTO_FOV_DEFAULT);
    },
    syncZoomUI: syncPhotoZoomUI,
    stepZoom: stepPhotoZoom,
    updateUI: updatePhotoUI,
    syncCameraUI,
    syncRaiseHandUI,
    syncDanceUI,
    cancelCountdown: cancelPhotoCountdown,
    takePhoto,
    capturePhotoNow,
  };
}
