import { mountTemplateRoot } from './hud-template-mount.js';
import { formatPttKeyLabel, parseSavedPttKey, validatePttKeyEvent } from './ptt-key.js';

export { createMicLevelRenderer } from './audio-check-ui.js';
export { clampLookSensitivity, saveCameraSettings } from './camera-settings.js';
export { saveGraphicsSettings } from './graphics.js';
export { createSettingsTabsController } from './hud-controls.js';

export const SETTINGS_POPOVER_HTML = `<div class="audio-popover settings-popover" role="group" aria-label="Settings menu" data-i18n-aria-label="hud.settingsGroupAria">
  <div class="settings-tabs" role="tablist" aria-label="Settings sections" data-i18n-aria-label="hud.settingsTabsAria">
    <button
      id="settings-tab-general"
      type="button"
      class="settings-tab reflow-btn is-active"
      role="tab"
      aria-selected="true"
      aria-controls="settings-panel-general"
      tabindex="0"
      data-settings-tab="general"
      data-i18n="hud.settingsTabGeneral"
    >General</button>
    <button
      id="settings-tab-audio"
      type="button"
      class="settings-tab reflow-btn"
      role="tab"
      aria-selected="false"
      aria-controls="settings-panel-audio"
      tabindex="-1"
      data-settings-tab="audio"
      data-i18n="hud.settingsTabAudio"
    >Audio</button>
    <button
      id="settings-tab-display"
      type="button"
      class="settings-tab reflow-btn"
      role="tab"
      aria-selected="false"
      aria-controls="settings-panel-display"
      tabindex="-1"
      data-settings-tab="display"
      data-i18n="hud.settingsTabDisplay"
    >Display</button>
  </div>
  <div id="settings-panel-general" class="settings-tabpanel" role="tabpanel" aria-labelledby="settings-tab-general">
    <div id="settings-actions" class="settings-actions">
      <div class="settings-section-title" data-i18n="hud.settingsSectionWorkspace">Workspace</div>
      <button id="hud-locale-toggle" type="button" class="button-quiet locale-toggle settings-item reflow-btn" aria-label="Language EN / KO, switch between English and Korean" data-i18n-aria-label="hud.languageToggleAria">
        <span class="settings-item-label" data-i18n="hud.language">Language</span>
        <span class="locale-pills"><span class="locale-opt" data-lang="en">EN</span><span class="locale-sep" aria-hidden="true">/</span><span class="locale-opt" data-lang="ko">KO</span></span>
      </button>
      <button id="shortcuts-toggle" type="button" class="button-quiet settings-item reflow-btn" data-state="on" aria-pressed="true" title="Keys" data-i18n-title="hud.shortcuts">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-keys"/><path class="shortcuts-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        <span id="shortcuts-label" data-i18n="hud.shortcuts">Keys</span>
      </button>
      <button id="nav-pad-toggle" type="button" class="button-quiet settings-item reflow-btn" aria-expanded="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-compass"/></svg>
        <span id="nav-pad-label" data-i18n="hud.navPad">Nav pad</span>
      </button>
      <div class="settings-divider" role="separator"></div>
      <div class="settings-section-title" data-i18n="hud.settingsSectionHelpRecovery">Help &amp; recovery</div>
      <button id="settings-respawn" type="button" class="button-quiet settings-item reflow-btn" title="Return to the arrival bridge if stuck or lost" data-i18n-title="hud.respawnTitle">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-respawn"/></svg>
        <span id="settings-respawn-label" data-i18n="hud.respawn">Respawn</span>
      </button>
      <button id="controls-help-toggle" type="button" class="button-quiet settings-item reflow-btn" aria-haspopup="dialog" aria-expanded="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-help"/></svg>
        <span id="controls-help-label" data-i18n="hud.controlsHelp">Controls &amp; help</span>
      </button>
      <button id="onboarding-replay-toggle" type="button" class="button-quiet settings-item reflow-btn">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-check"/></svg>
        <span id="onboarding-replay-label" data-i18n="hud.onboardingReplay">Quick-start guide</span>
      </button>
    </div>
  </div>
  <div id="settings-panel-audio" class="settings-tabpanel" role="tabpanel" aria-labelledby="settings-tab-audio" hidden>
    <div class="settings-actions">
      <button id="settings-audio-toggle" type="button" class="button-quiet settings-item reflow-btn" data-state="off" aria-pressed="false" title="Music" data-i18n-title="hud.music">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-music"/><path class="audio-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        <span id="settings-audio-label" data-i18n="hud.music">Music</span>
      </button>
      <button id="settings-quiet-toggle" type="button" class="button-quiet settings-item quiet-toggle reflow-btn" data-state="off" aria-pressed="false" title="Quiet mode" data-i18n-title="hud.quietMode">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-quiet"/></svg>
        <span id="settings-quiet-label" data-i18n="hud.quietMode">Quiet mode</span>
      </button>
      <button id="settings-desktop-alerts-toggle" type="button" class="button-quiet settings-item desktop-alerts-toggle reflow-btn" data-state="off" aria-pressed="false" title="Desktop alerts" data-i18n-title="hud.desktopAlerts">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-bell"/><path class="desktop-alerts-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        <span id="settings-desktop-alerts-label" data-i18n="hud.desktopAlerts">Desktop alerts</span>
      </button>
      <p id="settings-desktop-alerts-status" class="audio-field-note settings-desktop-alerts-status" hidden></p>
      <button id="settings-captions-toggle" type="button" class="button-quiet settings-item captions-settings-toggle reflow-btn" data-state="off" aria-pressed="false" title="Live captions" data-i18n-title="hud.liveCaptions">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.2 10.2a2.2 2.2 0 1 0 0 3.6m6.2-3.6a2.2 2.2 0 1 0 0 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        <span id="settings-captions-label" data-i18n="hud.liveCaptions">Live captions</span>
      </button>
      <p id="settings-captions-note" class="audio-field-note settings-captions-note" data-i18n="hud.liveCaptionsUnsupportedCapture" hidden>Live captions can be read here, but speaking captions requires a browser with Speech Recognition.</p>
    </div>
    <div class="settings-divider" role="separator"></div>
    <div class="settings-mixer">
      <div class="settings-section-title" data-i18n="hud.audioMixer">Audio mixer</div>
      <div class="audio-field">
        <label for="mic-mode" data-i18n="hud.micMode">Mic mode</label>
        <select id="mic-mode" name="mic-mode">
          <option value="toggle" data-i18n="hud.micModeToggle">Toggle (V)</option>
          <option value="ptt">Push-to-talk (Hold B)</option>
        </select>
      </div>
      <div id="ptt-key-field" class="audio-field ptt-key-field" hidden>
        <span id="ptt-key-label" class="ptt-key-label" data-i18n="hud.pttKey">Push-to-talk key</span>
        <div class="ptt-key-presets" role="group" aria-labelledby="ptt-key-label">
          <button type="button" class="button-quiet ptt-key-preset" data-ptt-key="Space" aria-pressed="false">Space</button>
          <button type="button" class="button-quiet ptt-key-preset" data-ptt-key="KeyB" aria-pressed="false">B</button>
          <button type="button" class="button-quiet ptt-key-preset" data-ptt-key="KeyT" aria-pressed="false">T</button>
          <button type="button" class="button-quiet ptt-key-preset" data-ptt-key="CapsLock" aria-pressed="false">Caps Lock</button>
        </div>
        <button id="ptt-key-capture" type="button" class="button-quiet ptt-key-capture" aria-pressed="false" data-i18n="hud.pttKeyCustom">Custom key…</button>
        <p id="ptt-key-status" class="audio-field-note ptt-key-status"></p>
      </div>
      <div class="audio-field">
        <label for="mic-device" data-i18n="hud.micDevice">Microphone</label>
        <select id="mic-device" name="mic-device">
          <option value="" data-i18n="hud.defaultMic">Default microphone</option>
        </select>
        <div class="mic-test-row">
          <button id="mic-test-toggle" type="button" class="button-quiet audio-action-btn" data-state="off" aria-pressed="false" title="Mic test" data-i18n-title="hud.micTest">
            <span id="mic-test-label" data-i18n="hud.micTest">Mic test</span>
          </button>
          <div
            id="mic-level-meter"
            class="mic-meter"
            role="meter"
            aria-label="Microphone input level"
            data-i18n-aria-label="hud.micLevelAria"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow="0"
          >
            <div id="mic-level-fill" class="mic-meter-fill"></div>
          </div>
        </div>
        <p id="mic-test-status" class="audio-field-note" hidden></p>
      </div>
      <div class="settings-divider" role="separator"></div>
      <div class="settings-voice-processing" role="group" aria-labelledby="voice-processing-heading">
        <div id="voice-processing-heading" class="settings-section-title" data-i18n="hud.voiceProcessing">Voice processing</div>
        <label class="settings-checkbox" for="voice-echo-cancellation">
          <input id="voice-echo-cancellation" name="voice-echo-cancellation" type="checkbox" checked />
          <span data-i18n="hud.echoCancellation">Echo cancellation</span>
        </label>
        <label class="settings-checkbox" for="voice-noise-suppression">
          <input id="voice-noise-suppression" name="voice-noise-suppression" type="checkbox" checked />
          <span data-i18n="hud.noiseSuppression">Noise suppression</span>
        </label>
        <label class="settings-checkbox" for="voice-auto-gain-control">
          <input id="voice-auto-gain-control" name="voice-auto-gain-control" type="checkbox" checked />
          <span data-i18n="hud.autoGainControl">Auto gain control</span>
        </label>
        <p class="audio-field-note" data-i18n="hud.voiceProcessingHint">Recommended on for laptop speakers.</p>
      </div>
      <div class="settings-divider" role="separator"></div>
      <div class="audio-field" id="speaker-field">
        <div class="audio-field-head">
          <label for="speaker-device" data-i18n="hud.speakerDevice">Speaker</label>
          <button id="speaker-test" type="button" class="button-quiet audio-action-btn" data-i18n="hud.speakerTest">Test speaker</button>
        </div>
        <select id="speaker-device" name="speaker-device">
          <option value="" data-i18n="hud.defaultSpeaker">Default speaker</option>
        </select>
        <p id="speaker-unsupported" class="audio-field-note" data-i18n="hud.speakerUnsupported" hidden>Speaker selection is not supported in this browser; using system default.</p>
        <p id="speaker-status" class="audio-field-note" hidden></p>
      </div>
      <div class="audio-field">
        <div class="audio-field-head">
          <label for="music-volume" data-i18n="hud.musicVolume">Park music</label>
          <output id="music-volume-value" for="music-volume">100%</output>
        </div>
        <input id="music-volume" type="range" min="0" max="100" step="1" value="100" />
        <p id="music-ducking-status" class="audio-field-note" hidden></p>
      </div>
      <label class="settings-checkbox" for="music-ducking">
        <input id="music-ducking" name="music-ducking" type="checkbox" checked />
        <span data-i18n="hud.musicDucking">Duck music during voice</span>
      </label>
      <div class="audio-field">
        <div class="audio-field-head">
          <label for="sfx-volume" data-i18n="hud.sfxVolume">Sound effects</label>
          <output id="sfx-volume-value" for="sfx-volume">100%</output>
        </div>
        <input id="sfx-volume" type="range" min="0" max="100" step="1" value="100" />
      </div>
      <div class="audio-field">
        <div class="audio-field-head">
          <label for="voice-volume" data-i18n="hud.voiceVolume">Voice chat</label>
          <output id="voice-volume-value" for="voice-volume">100%</output>
        </div>
        <input id="voice-volume" type="range" min="0" max="100" step="1" value="100" />
      </div>
      <div class="settings-divider" role="separator"></div>
      <div class="settings-webcam" role="group" aria-labelledby="settings-webcam-heading">
        <div id="settings-webcam-heading" class="settings-section-title" data-i18n="hud.webcamSection">Webcam video</div>
        <div class="audio-field">
          <div class="audio-field-head">
            <label for="webcam-device" data-i18n="hud.cameraDevice">Camera</label>
            <button id="webcam-preview-toggle" type="button" class="button-quiet audio-action-btn" data-state="off" aria-pressed="false" title="Preview camera" data-i18n-title="arrival.testCamera">
              <span id="webcam-preview-label" data-i18n="arrival.testCamera">Preview camera</span>
            </button>
          </div>
          <select id="webcam-device" name="webcam-device">
            <option value="" data-i18n="hud.defaultCamera">Default camera</option>
          </select>
          <div id="webcam-settings-preview" class="camera-preview-frame" hidden>
            <video id="webcam-settings-preview-video" class="camera-preview-video" autoplay muted playsinline aria-label="Local camera preview" data-i18n-aria-label="arrival.cameraPreviewAria"></video>
          </div>
          <p id="webcam-settings-status" class="audio-field-note" hidden></p>
          <p id="webcam-settings-recovery" class="audio-field-note entry-audio-recovery" hidden></p>
        </div>
        <label class="settings-checkbox" for="webcam-low-bandwidth">
          <input id="webcam-low-bandwidth" name="webcam-low-bandwidth" type="checkbox" />
          <span data-i18n="hud.webcamLowBandwidth">Low-bandwidth video (180p · 15 fps)</span>
        </label>
        <p class="audio-field-note" data-i18n="hud.webcamLowBandwidthHint">Reduces video resolution and bitrate for smoother 3D frame rates.</p>
      </div>
    </div>
  </div>
  <div id="settings-panel-display" class="settings-tabpanel" role="tabpanel" aria-labelledby="settings-tab-display" hidden>
    <div id="camera-settings" class="settings-camera" role="group" aria-label="Camera controls" data-i18n-aria-label="hud.cameraGroupAria">
      <div class="settings-section-title" data-i18n="hud.camera">Camera</div>
      <div class="settings-actions">
        <button id="settings-camera-toggle" type="button" class="button-quiet settings-item reflow-btn" data-mode="first-person" aria-pressed="false" aria-keyshortcuts="c" title="Third-person view (C)" data-i18n-title="hud.cameraThirdPersonTitle">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-camera-view"/></svg>
          <span id="settings-camera-label" data-i18n="hud.cameraThirdPerson">Third-person view</span>
        </button>
        <button id="settings-photo-toggle" type="button" class="button-quiet settings-item reflow-btn" aria-pressed="false" aria-label="Enter photo mode (P)" data-i18n-aria-label="hud.photoModeAria" title="Enter photo mode (P)" data-i18n-title="hud.photoModeAria">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-photo"/></svg>
          <span id="settings-photo-label" data-i18n="hud.photoMode">Photo</span>
        </button>
      </div>
      <div class="audio-field">
        <div class="audio-field-head">
          <label for="look-sensitivity" data-i18n="hud.lookSensitivity">Look sensitivity</label>
          <output id="look-sensitivity-value" for="look-sensitivity">100%</output>
        </div>
        <input id="look-sensitivity" type="range" min="25" max="250" step="5" value="100" />
      </div>
      <label class="settings-checkbox" for="invert-y">
        <input id="invert-y" type="checkbox" />
        <span data-i18n="hud.invertY">Invert Y-axis</span>
      </label>
    </div>
    <div class="settings-divider" role="separator"></div>
    <div class="settings-graphics">
      <div class="settings-section-title" data-i18n="hud.graphics">Graphics</div>
      <div class="audio-field">
        <label for="graphics-preset" data-i18n="hud.graphicsQuality">Quality</label>
        <select id="graphics-preset" name="graphics-preset">
          <option value="low" data-i18n="hud.graphicsLow">Low</option>
          <option value="medium" data-i18n="hud.graphicsMedium">Medium</option>
          <option value="high" data-i18n="hud.graphicsHigh" selected>High</option>
        </select>
      </div>
      <label class="settings-checkbox" for="graphics-bloom">
        <input id="graphics-bloom" name="graphics-bloom" type="checkbox" checked />
        <span data-i18n="hud.graphicsBloom">Bloom glow</span>
      </label>
    </div>
  </div>
</div>`;

export function mountSettingsPopover(audioSettingsEl = null, doc = document) {
  return mountTemplateRoot({
    container: audioSettingsEl,
    containerId: 'audio-settings',
    existingSelector: '.settings-popover',
    html: SETTINGS_POPOVER_HTML,
    doc,
  });
}

export function createPttKeyController({
  root,
  isVisible,
  getActiveKey,
  onSelectKey,
  onReleasePtt,
  t,
  announcer,
}) {
  const announce = (msg) =>
    announcer?.announcePolite?.(msg, { dedupeKey: 'ptt-key-capture', forceRepeat: true });
  const field = root?.querySelector('#ptt-key-field') ?? null;
  const presetButtons = Array.from(root?.querySelectorAll('.ptt-key-preset') ?? []);
  const captureButton = root?.querySelector('#ptt-key-capture') ?? null;
  const statusEl = root?.querySelector('#ptt-key-status') ?? null;
  let capturing = false;
  let errorKeyLabel = null;

  function sync() {
    if (!field) return;
    const visible = Boolean(isVisible());
    field.hidden = !visible;
    if (!visible && capturing) {
      capturing = false;
      errorKeyLabel = null;
    }
    const activeCode = parseSavedPttKey(getActiveKey());
    const activeLabel = formatPttKeyLabel(activeCode);
    let matchedPreset = false;
    for (const btn of presetButtons) {
      const isSelected = btn.dataset.pttKey === activeCode;
      if (isSelected) matchedPreset = true;
      btn.setAttribute('aria-pressed', String(isSelected));
    }
    if (captureButton) {
      captureButton.setAttribute('aria-pressed', String(capturing));
      captureButton.textContent = capturing
        ? t('hud.pttKeyListening')
        : matchedPreset
          ? t('hud.pttKeyCustom')
          : t('hud.pttKeyCustomCurrent', { key: activeLabel });
    }
    if (statusEl) {
      if (errorKeyLabel) {
        statusEl.dataset.tone = 'error';
        statusEl.textContent = t('hud.pttKeyReserved', { key: errorKeyLabel });
      } else if (capturing) {
        delete statusEl.dataset.tone;
        statusEl.textContent = t('hud.pttKeyCaptureHint');
      } else {
        delete statusEl.dataset.tone;
        statusEl.textContent = t('hud.pttKeyHint', { key: activeLabel });
      }
    }
  }

  function startCapture() {
    onReleasePtt?.();
    capturing = true;
    errorKeyLabel = null;
    sync();
    announce?.(t('hud.pttKeyListening'));
  }

  function stopCapture({ clearError = false } = {}) {
    if (!capturing && (!clearError || !errorKeyLabel)) return;
    capturing = false;
    if (clearError) errorKeyLabel = null;
    sync();
  }

  function handleKeyDown(event) {
    if (!capturing) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return true;
    const result = validatePttKeyEvent(event);
    if (result.status === 'cancel') {
      stopCapture({ clearError: true });
      return true;
    }
    if (result.status === 'reserved') {
      errorKeyLabel = result.label;
      sync();
      announce?.(t('hud.pttKeyReserved', { key: result.label }));
      return true;
    }
    if (result.status !== 'ok') return true;
    capturing = false;
    errorKeyLabel = null;
    onReleasePtt?.();
    onSelectKey(result.code, result.label);
    announce?.(t('hud.pttKeySaved', { key: result.label }));
    return true;
  }

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const nextCode = btn.dataset.pttKey;
      if (!nextCode) return;
      stopCapture({ clearError: true });
      onReleasePtt?.();
      const validated = parseSavedPttKey(nextCode);
      const nextLabel = formatPttKeyLabel(validated);
      onSelectKey(validated, nextLabel);
      announce?.(t('hud.pttKeySaved', { key: nextLabel }));
    });
  }
  captureButton?.addEventListener('click', () => {
    if (capturing) stopCapture({ clearError: true });
    else startCapture();
  });

  sync();

  return {
    sync,
    stopCapture,
    handleKeyDown,
    isCapturing: () => capturing,
  };
}
