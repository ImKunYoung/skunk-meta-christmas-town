import { spots as defaultSpots } from '../shared/navigation.js';
import { createMicLevelRenderer, syncToggleButton } from './audio-check-ui.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import { clampLookSensitivity, saveCameraSettings } from './camera-settings.js';
import { setElementDisabled } from './focus.js';
import { saveGraphicsSettings } from './graphics.js';
import { createSettingsTabsController } from './hud-controls.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import { localizeSpot as defaultLocalizeSpot, getLocale, t } from './i18n-core.js';
import { formatPttKeyLabel, parseSavedPttKey, validatePttKeyEvent } from './ptt-key.js';
import { getWebcamBackgroundPresetLabelKey } from './webcam-backgrounds.js';

export {
  clampLookSensitivity,
  createMicLevelRenderer,
  createSettingsTabsController,
  saveCameraSettings,
  saveGraphicsSettings,
};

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
      <div class="audio-field settings-home-landmark-field">
        <label for="settings-home-landmark" data-i18n="hud.homeLandmark">Home landmark</label>
        <div class="settings-home-landmark-row">
          <select id="settings-home-landmark" name="settings-home-landmark">
            <option value="" data-i18n="hud.homeLandmarkDefault">Marigold Bridge (default)</option>
          </select>
          <button id="settings-go-home" type="button" class="button-quiet audio-action-btn settings-go-home-btn" title="Warp to your saved home landmark" data-i18n-title="hud.goHomeTitle" disabled>
            <span id="settings-go-home-label" data-i18n="hud.goHome">Go Home</span>
          </button>
        </div>
      </div>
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
      <div class="audio-field settings-caption-language-field">
        <label for="settings-caption-language" data-i18n="hud.captionLanguage">Spoken language</label>
        <select id="settings-caption-language" name="settings-caption-language">
          <option value="auto" data-i18n="hud.captionLanguageAuto">Auto (follow UI language)</option>
          <option value="en-US">English (en-US)</option>
          <option value="ko-KR">Korean (ko-KR)</option>
          <option value="es-ES">Spanish (es-ES)</option>
          <option value="es-MX">Spanish (es-MX)</option>
          <option value="ja-JP">Japanese (ja-JP)</option>
          <option value="zh-CN">Chinese (zh-CN)</option>
          <option value="fr-FR">French (fr-FR)</option>
          <option value="de-DE">German (de-DE)</option>
          <option value="pt-BR">Portuguese (pt-BR)</option>
        </select>
        <p id="settings-caption-language-error" class="audio-field-note settings-captions-error" hidden></p>
      </div>
    </div>
    <div class="settings-divider" role="separator"></div>
    <div class="settings-mixer">
      <div class="settings-section-title" data-i18n="hud.audioMixer">Audio mixer</div>
      <div class="audio-field">
        <label for="mic-mode" data-i18n="hud.micMode">Mic mode</label>
        <select id="mic-mode" name="mic-mode">
          <option value="toggle" data-i18n="hud.micModeToggle">Toggle (V)</option>
          <option value="ptt">Push-to-talk (Hold B)</option>
          <option value="ptm">Push-to-mute (Hold B)</option>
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
            <span id="webcam-settings-preview-badge" class="camera-preview-badge" hidden></span>
          </div>
          <p id="webcam-settings-status" class="audio-field-note" role="status" aria-live="polite" aria-atomic="true"></p>
          <p id="webcam-settings-recovery" class="audio-field-note entry-audio-recovery" role="alert" aria-live="assertive" aria-atomic="true"></p>
        </div>
        <div id="webcam-blur-group" class="webcam-blur-field">
          <span id="webcam-blur-label" class="webcam-blur-label" data-i18n="webcam.blurLabel">Background</span>
          <div class="webcam-blur-segmented" role="group" aria-labelledby="webcam-blur-label">
            <button type="button" class="webcam-blur-option" data-blur-mode="off" aria-pressed="true" data-i18n="webcam.blurOff">Off</button>
            <button type="button" class="webcam-blur-option" data-blur-mode="light" aria-pressed="false" data-i18n="webcam.blurLight">Light blur</button>
            <button type="button" class="webcam-blur-option" data-blur-mode="strong" aria-pressed="false" data-i18n="webcam.blurStrong">Strong blur</button>
          </div>
          <div class="webcam-preset-strip" role="group" aria-label="Virtual background presets" data-i18n-aria-label="webcam.presetsGroupAria">
            <button type="button" class="webcam-preset-option" data-blur-mode="plaza-de-flores" aria-pressed="false" title="Plaza de Flores" data-i18n-title="webcam.presetPlazaDeFlores">
              <span class="webcam-preset-thumb" data-preset="plaza-de-flores" aria-hidden="true"></span>
              <span class="webcam-preset-name" data-i18n="webcam.presetPlazaDeFlores">Plaza de Flores</span>
            </button>
            <button type="button" class="webcam-preset-option" data-blur-mode="candlelit-courtyard" aria-pressed="false" title="Candlelit Courtyard" data-i18n-title="webcam.presetCandlelitCourtyard">
              <span class="webcam-preset-thumb" data-preset="candlelit-courtyard" aria-hidden="true"></span>
              <span class="webcam-preset-name" data-i18n="webcam.presetCandlelitCourtyard">Candlelit Courtyard</span>
            </button>
            <button type="button" class="webcam-preset-option" data-blur-mode="marigold-bridge" aria-pressed="false" title="Marigold Bridge" data-i18n-title="webcam.presetMarigoldBridge">
              <span class="webcam-preset-thumb" data-preset="marigold-bridge" aria-hidden="true"></span>
              <span class="webcam-preset-name" data-i18n="webcam.presetMarigoldBridge">Marigold Bridge</span>
            </button>
            <button type="button" class="webcam-preset-option" data-blur-mode="warm-studio" aria-pressed="false" title="Warm Studio" data-i18n-title="webcam.presetWarmStudio">
              <span class="webcam-preset-thumb" data-preset="warm-studio" aria-hidden="true"></span>
              <span class="webcam-preset-name" data-i18n="webcam.presetWarmStudio">Warm Studio</span>
            </button>
          </div>
        </div>
        <label class="settings-checkbox" for="webcam-low-bandwidth">
          <input id="webcam-low-bandwidth" name="webcam-low-bandwidth" type="checkbox" />
          <span data-i18n="hud.webcamLowBandwidth">Low-bandwidth video (180p · 15 fps)</span>
        </label>
        <p class="audio-field-note" data-i18n="hud.webcamLowBandwidthHint">Reduces video resolution and bitrate for smoother 3D frame rates.</p>
        <label class="settings-checkbox" for="webcam-hide-incoming-video">
          <input id="webcam-hide-incoming-video" name="webcam-hide-incoming-video" type="checkbox" />
          <span data-i18n="hud.webcamHideIncomingVideo">Pause incoming video</span>
        </label>
        <p class="audio-field-note" data-i18n="hud.webcamHideIncomingVideoHint">Hide remote camera feeds while keeping spatial voice and avatar tiles active.</p>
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
  getMicMode = () => 'ptt',
  getActiveKey,
  getMigrationNotice = null,
  onSelectKey,
  onReleasePtt,
  t,
  announcer,
}) {
  const announce = (msg) =>
    announcer?.announcePolite?.(msg, { dedupeKey: 'ptt-key-capture', forceRepeat: true });
  const field = root?.querySelector('#ptt-key-field') ?? null;
  const labelEl = root?.querySelector('#ptt-key-label') ?? null;
  const presetButtons = Array.from(root?.querySelectorAll('.ptt-key-preset') ?? []);
  const captureButton = root?.querySelector('#ptt-key-capture') ?? null;
  const statusEl = root?.querySelector('#ptt-key-status') ?? null;
  let capturing = false;
  let errorKeyLabel = null;

  function sync() {
    if (!field) return;
    const visible = Boolean(isVisible());
    const isPtm = getMicMode?.() === 'ptm';
    field.hidden = !visible;
    if (!visible && capturing) {
      capturing = false;
      errorKeyLabel = null;
    }
    if (labelEl) {
      labelEl.textContent = t(isPtm ? 'hud.ptmKey' : 'hud.pttKey');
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
      const migrationNotice = typeof getMigrationNotice === 'function' ? getMigrationNotice() : '';
      if (errorKeyLabel) {
        statusEl.dataset.tone = 'error';
        statusEl.textContent = t('hud.pttKeyReserved', { key: errorKeyLabel });
      } else if (capturing) {
        delete statusEl.dataset.tone;
        statusEl.textContent = t('hud.pttKeyCaptureHint');
      } else if (migrationNotice) {
        delete statusEl.dataset.tone;
        statusEl.textContent = migrationNotice;
      } else {
        delete statusEl.dataset.tone;
        statusEl.textContent = t(isPtm ? 'hud.ptmKeyHint' : 'hud.pttKeyHint', {
          key: activeLabel,
        });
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
    announce?.(
      t(getMicMode?.() === 'ptm' ? 'hud.ptmKeySaved' : 'hud.pttKeySaved', { key: result.label }),
    );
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
      announce?.(
        t(getMicMode?.() === 'ptm' ? 'hud.ptmKeySaved' : 'hud.pttKeySaved', { key: nextLabel }),
      );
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

export function createHudSettingsPopoverController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    get,
    audioSettings,
    audioSettingsSummary,
    motionButton,
    coarsePointer,
    applyStaticLocale,
    bindLocaleButton,
    cocoAudio,
    audioStorageKeys,
    musicDuckingStorageKey,
    writeStorage,
    getLocalStorage,
    getSelf,
    getSocket,
    getWorld,
    getVoice,
    getVoiceInitPromise,
    initVoiceForConnection,
    getVoiceVolume,
    setVoiceVolume,
    getLookSensitivity,
    setLookSensitivity,
    getInvertY,
    setInvertY,
    getGraphicsSettings,
    setGraphicsSettings,
    getSavedAudioProcessing,
    setSavedAudioProcessing,
    getSavedMicMode,
    getActivePttKey,
    getActivePttKeyLabel,
    getPttMigrationNotice = null,
    applyPttKeySelection,
    applyMicModeSelection,
    applyMicDeviceSelection,
    applyOutputDevice,
    runSpeakerTest,
    getSpeakerStatusKey,
    populateAudioDeviceSelect,
    getMusicDuckingEnabled,
    setMusicDuckingEnabled,
    getMusicDuckingActive,
    syncMusicDucking,
    getQuietMode,
    setQuietMode,
    getLiveCaptionsEnabled,
    setLiveCaptionsEnabled,
    getCaptionLanguage = () => 'auto',
    getCaptionLanguageError = () => '',
    getLiveCaptions = () => null,
    onCaptionLanguageChange = () => {},
    getCharacterShortcutsEnabled,
    setCharacterShortcuts,
    getPhotoMode,
    setPhotoMode,
    getRespawnEnabled,
    spots = defaultSpots,
    localizeSpot = defaultLocalizeSpot,
    getHomeSpotId = () => null,
    setHomeSpotId = () => {},
    getBackgroundAlerts,
    ensureBackgroundAlerts,
    handleAudioToggleClick,
    toggleCameraView,
    requestTeleport,
    overlayManager,
    activeSpeakerHud,
    soloBannerController,
    clearDeferredOnboarding,
    ensureOnboardingChecklist,
    getOnboardingBodyScrollObserver,
    focusWorld,
    releaseHudFocus,
    announcer,
    renderMicTestUI,
    renderSpeakerStatus,
    ensureWebcamRuntime,
    getWebcamRuntime,
    setSavedCameraDeviceId,
    getSavedWebcamLowBandwidth,
    setSavedWebcamLowBandwidth,
    getSavedWebcamHideIncomingVideo,
    setSavedWebcamHideIncomingVideo,
    getSavedWebcamBlur,
    setSavedWebcamBlur,
    refreshCameraDevices,
  } = bridge;

  const popoverEl = mountSettingsPopover(audioSettings);
  if (popoverEl && getLocale() !== 'en') {
    applyStaticLocale(popoverEl);
  }

  const settingsTabGeneral = get('settings-tab-general');
  const settingsTabAudio = get('settings-tab-audio');
  const settingsTabDisplay = get('settings-tab-display');
  const settingsPanelGeneral = get('settings-panel-general');
  const settingsDesktopAlertsButton = get('settings-desktop-alerts-toggle');
  const settingsDesktopAlertsLabel = get('settings-desktop-alerts-label');
  const settingsDesktopAlertsStatus = get('settings-desktop-alerts-status');
  const settingsCaptionsButton = get('settings-captions-toggle');
  const settingsCaptionsLabel = get('settings-captions-label');
  const settingsCaptionsNote = get('settings-captions-note');
  const settingsCaptionLanguageSelect = get('settings-caption-language');
  const settingsCaptionLanguageError = get('settings-caption-language-error');
  const settingsPanelAudio = get('settings-panel-audio');
  const settingsPanelDisplay = get('settings-panel-display');
  const settingsHomeLandmarkSelect = get('settings-home-landmark');
  const settingsGoHomeButton = get('settings-go-home');
  const settingsRespawnButton = get('settings-respawn');
  const navPadToggle = get('nav-pad-toggle');
  const controlsHelpToggle = get('controls-help-toggle');
  const onboardingReplayToggle = get('onboarding-replay-toggle');
  const settingsCameraButton = get('settings-camera-toggle');
  const settingsCameraLabel = get('settings-camera-label');
  const settingsPhotoButton = get('settings-photo-toggle');
  const settingsPhotoLabel = get('settings-photo-label');
  const settingsAudioButton = get('settings-audio-toggle');
  const settingsAudioLabel = get('settings-audio-label');
  const settingsQuietButton = get('settings-quiet-toggle');
  const settingsQuietLabel = get('settings-quiet-label');
  const shortcutsButton = get('shortcuts-toggle');
  const shortcutsLabel = get('shortcuts-label');
  const micModeSelect = get('mic-mode');
  const micDeviceSelect = get('mic-device');
  const micTestToggle = get('mic-test-toggle');
  const micTestLabel = get('mic-test-label');
  const micLevelMeter = get('mic-level-meter');
  const micLevelFill = get('mic-level-fill');
  const micTestStatus = get('mic-test-status');
  const voiceEchoCancellationInput = get('voice-echo-cancellation');
  const voiceNoiseSuppressionInput = get('voice-noise-suppression');
  const voiceAutoGainControlInput = get('voice-auto-gain-control');
  const speakerDeviceSelect = get('speaker-device');
  const speakerTestButton = get('speaker-test');
  const speakerUnsupported = get('speaker-unsupported');
  const speakerStatus = get('speaker-status');
  const musicVolumeInput = get('music-volume');
  const musicVolumeValue = get('music-volume-value');
  const musicDuckingInput = get('music-ducking');
  const musicDuckingStatus = get('music-ducking-status');
  const sfxVolumeInput = get('sfx-volume');
  const sfxVolumeValue = get('sfx-volume-value');
  const voiceVolumeInput = get('voice-volume');
  const voiceVolumeValue = get('voice-volume-value');
  const webcamDeviceSelect = get('webcam-device');
  const webcamPreviewToggle = get('webcam-preview-toggle');
  const webcamPreviewLabel = get('webcam-preview-label');
  const webcamSettingsPreview = get('webcam-settings-preview');
  const webcamSettingsPreviewVideo = get('webcam-settings-preview-video');
  const webcamSettingsPreviewBadge = get('webcam-settings-preview-badge');
  const webcamSettingsStatus = get('webcam-settings-status');
  const webcamSettingsRecovery = get('webcam-settings-recovery');
  const webcamBlurGroup = get('webcam-blur-group');
  const webcamLowBandwidthInput = get('webcam-low-bandwidth');
  const webcamHideIncomingVideoInput = get('webcam-hide-incoming-video');
  const lookSensitivityInput = get('look-sensitivity');
  const lookSensitivityValue = get('look-sensitivity-value');
  const invertYInput = get('invert-y');
  const graphicsPresetSelect = get('graphics-preset');
  const graphicsBloomInput = get('graphics-bloom');

  bindLocaleButton?.(get('hud-locale-toggle'));
  const hudMicLevelRenderer = createMicLevelRenderer([
    { container: audioSettings, fill: micLevelFill, meter: micLevelMeter },
  ]);
  createSettingsTabsController({
    initialTab: 'general',
    tabs: [
      { id: 'general', button: settingsTabGeneral, panel: settingsPanelGeneral },
      { id: 'audio', button: settingsTabAudio, panel: settingsPanelAudio },
      { id: 'display', button: settingsTabDisplay, panel: settingsPanelDisplay },
    ],
  });

  function attachMotionButton() {
    if (motionButton) {
      settingsPanelDisplay?.querySelector('.settings-graphics')?.append(motionButton);
    }
  }
  if (getSelf()) {
    attachMotionButton();
  }

  function renderMusicDuckingStatus() {
    if (!musicDuckingStatus) return;
    const musicDuckingActive = Boolean(getMusicDuckingActive());
    musicDuckingStatus.hidden = !musicDuckingActive;
    musicDuckingStatus.textContent = musicDuckingActive ? t('hud.musicDuckingActive') : '';
    if (musicDuckingActive) {
      musicDuckingStatus.dataset.tone = 'active';
    } else {
      delete musicDuckingStatus.dataset.tone;
    }
  }

  function syncVolumeControls() {
    const musicPct = Math.round(cocoAudio.musicVolume * 100);
    if (musicVolumeInput) musicVolumeInput.value = String(musicPct);
    if (musicVolumeValue) musicVolumeValue.textContent = `${musicPct}%`;
    if (musicDuckingInput) musicDuckingInput.checked = Boolean(getMusicDuckingEnabled());
    renderMusicDuckingStatus();
    const sfxPct = Math.round(cocoAudio.sfxVolume * 100);
    if (sfxVolumeInput) sfxVolumeInput.value = String(sfxPct);
    if (sfxVolumeValue) sfxVolumeValue.textContent = `${sfxPct}%`;
    const voicePct = Math.round(getVoiceVolume() * 100);
    if (voiceVolumeInput) voiceVolumeInput.value = String(voicePct);
    if (voiceVolumeValue) voiceVolumeValue.textContent = `${voicePct}%`;
    if (micModeSelect) micModeSelect.value = getSavedMicMode();
  }

  function syncCameraControls() {
    const pct = Math.round(getLookSensitivity() * 100);
    if (lookSensitivityInput) lookSensitivityInput.value = String(pct);
    if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
    if (invertYInput) invertYInput.checked = getInvertY();
  }

  function syncGraphicsControls() {
    const graphicsSettings = getGraphicsSettings();
    if (graphicsPresetSelect) graphicsPresetSelect.value = graphicsSettings.preset;
    if (graphicsBloomInput) graphicsBloomInput.checked = graphicsSettings.bloom;
  }

  function syncAudioProcessingControls() {
    const savedAudioProcessing = getSavedAudioProcessing();
    if (voiceEchoCancellationInput) {
      voiceEchoCancellationInput.checked = savedAudioProcessing.echoCancellation;
    }
    if (voiceNoiseSuppressionInput) {
      voiceNoiseSuppressionInput.checked = savedAudioProcessing.noiseSuppression;
    }
    if (voiceAutoGainControlInput) {
      voiceAutoGainControlInput.checked = savedAudioProcessing.autoGainControl;
    }
  }

  function applyAudioProcessingChange(key, enabled) {
    const nextValue = Boolean(enabled);
    setSavedAudioProcessing({ ...getSavedAudioProcessing(), [key]: nextValue });
    writeStorage(audioStorageKeys[key], String(nextValue));
    syncAudioProcessingControls();
    void getVoice()?.setAudioProcessing({ [key]: nextValue });
  }

  function syncHudMicModeOptionLabel(label) {
    const key = getActivePttKeyLabel();
    const pttLabel =
      typeof label === 'string'
        ? label
        : (label?.pttLabel ??
          (coarsePointer.matches ? t('hud.micModePttTouch') : t('hud.micModePtt', { key })));
    const ptmLabel =
      typeof label === 'object' && label?.ptmLabel ? label.ptmLabel : t('hud.micModePtm', { key });
    const pttOption = micModeSelect?.querySelector('option[value="ptt"]');
    if (pttOption) pttOption.textContent = pttLabel;
    const ptmOption = micModeSelect?.querySelector('option[value="ptm"]');
    if (ptmOption) ptmOption.textContent = ptmLabel;
  }

  function updateAudioButton() {
    const on = cocoAudio.active;
    syncToggleButton(settingsAudioButton, {
      pressed: on,
      state: on ? 'on' : 'off',
      label: t('hud.music'),
      labelEl: settingsAudioLabel,
      ariaLabel: null,
    });
  }

  function updateQuietModeUI() {
    const on = Boolean(getQuietMode());
    syncToggleButton(settingsQuietButton, {
      pressed: on,
      state: on ? 'on' : 'off',
      label: t('hud.quietMode'),
      labelEl: settingsQuietLabel,
      ariaLabel: null,
    });
  }

  function updateLiveCaptionsUI() {
    const on = Boolean(getLiveCaptionsEnabled());
    const state = on ? 'on' : 'off';
    const title = on ? t('hud.liveCaptionsOnTitle') : t('hud.liveCaptionsOffTitle');
    syncToggleButton(settingsCaptionsButton, {
      pressed: on,
      state,
      label: t('hud.liveCaptions'),
      labelEl: settingsCaptionsLabel,
      ariaLabel: null,
      title,
    });
    if (settingsCaptionsNote) {
      const supported =
        typeof window !== 'undefined' &&
        typeof (window.SpeechRecognition ?? window.webkitSpeechRecognition) === 'function';
      settingsCaptionsNote.hidden = supported;
      settingsCaptionsNote.textContent = t('hud.liveCaptionsUnsupportedCapture');
    }
    const captionLanguage = getCaptionLanguage();
    if (settingsCaptionLanguageSelect) {
      settingsCaptionLanguageSelect.value = captionLanguage;
    }
    const liveCaptions = getLiveCaptions();
    liveCaptions?.syncLanguageSelect(captionLanguage);
    const unsupportedTag = getCaptionLanguageError();
    const errorMsg = unsupportedTag
      ? t('hud.captionLanguageUnsupported', { lang: unsupportedTag })
      : '';
    if (settingsCaptionLanguageError) {
      settingsCaptionLanguageError.textContent = errorMsg;
      settingsCaptionLanguageError.hidden = !errorMsg;
    }
    liveCaptions?.hud.setLanguageError(errorMsg);
  }

  function updateDesktopAlertsUI() {
    const backgroundAlerts = getBackgroundAlerts();
    if (!settingsDesktopAlertsButton || !backgroundAlerts) return;
    const ui = backgroundAlerts.getUiState();
    const label = t('hud.desktopAlerts');
    syncToggleButton(settingsDesktopAlertsButton, {
      pressed: ui.enabled,
      state: ui.state,
      label,
      labelEl: settingsDesktopAlertsLabel,
      ariaLabel: null,
      title: ui.enabled ? t('hud.desktopAlertsOnTitle') : t('hud.desktopAlertsOffTitle'),
    });
    setElementDisabled(settingsDesktopAlertsButton, ui.disabled, {
      doc,
      candidates: [
        settingsQuietButton,
        micModeSelect,
        settingsAudioButton,
        settingsTabAudio,
        audioSettingsSummary,
      ],
      fallback: focusWorld,
    });
    if (settingsDesktopAlertsStatus) {
      if (ui.statusKey) {
        settingsDesktopAlertsStatus.textContent = t(ui.statusKey);
        if (ui.tone) settingsDesktopAlertsStatus.dataset.tone = ui.tone;
        else delete settingsDesktopAlertsStatus.dataset.tone;
        settingsDesktopAlertsStatus.hidden = false;
      } else {
        settingsDesktopAlertsStatus.textContent = '';
        delete settingsDesktopAlertsStatus.dataset.tone;
        settingsDesktopAlertsStatus.hidden = true;
      }
    }
  }

  function updateShortcutsUI() {
    const on = Boolean(getCharacterShortcutsEnabled());
    syncToggleButton(shortcutsButton, {
      pressed: on,
      state: on ? 'on' : 'off',
      label: t('hud.shortcuts'),
      labelEl: shortcutsLabel,
      ariaLabel: null,
    });
  }

  function updateCameraUI() {
    const mode = getWorld()?.cameraMode ?? 'first-person';
    const isThird = mode === 'third-person';
    if (settingsCameraButton) {
      settingsCameraButton.dataset.mode = mode;
      syncToggleButton(settingsCameraButton, {
        pressed: isThird,
        label: t('hud.cameraThirdPerson'),
        labelEl: settingsCameraLabel,
        title: t('hud.cameraThirdPersonTitle'),
        ariaLabel: null,
      });
    }
  }

  function syncSettingsPhotoButton() {
    const photoAria = t('hud.photoModeAria');
    const photoText = t('hud.photoMode');
    if (settingsPhotoButton) {
      settingsPhotoButton.setAttribute('aria-pressed', String(Boolean(getPhotoMode())));
      settingsPhotoButton.setAttribute('aria-label', photoAria);
      settingsPhotoButton.title = photoAria;
    }
    if (settingsPhotoLabel) {
      settingsPhotoLabel.textContent = photoText;
    }
  }

  function populateHomeLandmarkSelect() {
    if (!settingsHomeLandmarkSelect) return;
    const currentValue = getHomeSpotId?.() ?? '';
    const candidateSpots = Array.isArray(spots) ? spots : [];
    const fragment = doc.createDocumentFragment();
    const defaultOption = doc.createElement('option');
    defaultOption.value = '';
    defaultOption.textContent = t('hud.homeLandmarkDefault');
    fragment.append(defaultOption);
    for (const spot of candidateSpots) {
      if (!spot?.id) continue;
      const opt = doc.createElement('option');
      opt.value = spot.id;
      opt.textContent = localizeSpot?.(spot)?.name || spot.name || spot.id;
      fragment.append(opt);
    }
    settingsHomeLandmarkSelect.replaceChildren(fragment);
    settingsHomeLandmarkSelect.value = currentValue;
  }

  function syncHomeLandmarkControls() {
    const activeHomeSpotId = getHomeSpotId?.() ?? '';
    if (settingsHomeLandmarkSelect) {
      settingsHomeLandmarkSelect.value = activeHomeSpotId;
    }
    if (settingsGoHomeButton) {
      const goHomeEnabled = Boolean(activeHomeSpotId) && Boolean(getRespawnEnabled());
      setElementDisabled(settingsGoHomeButton, !goHomeEnabled, {
        doc,
        candidates: [
          settingsHomeLandmarkSelect,
          settingsRespawnButton,
          controlsHelpToggle,
          onboardingReplayToggle,
          navPadToggle,
          shortcutsButton,
          settingsTabGeneral,
          audioSettingsSummary,
        ],
        fallback: focusWorld,
      });
    }
  }

  function syncSettingsRespawnDisabled() {
    syncHomeLandmarkControls();
    if (!settingsRespawnButton) return;
    const respawnEnabled = Boolean(getRespawnEnabled());
    setElementDisabled(settingsRespawnButton, !respawnEnabled, {
      doc,
      candidates: [
        controlsHelpToggle,
        onboardingReplayToggle,
        navPadToggle,
        shortcutsButton,
        settingsTabGeneral,
        audioSettingsSummary,
      ],
      fallback: focusWorld,
    });
  }

  function refreshLocaleDefaults() {
    populateHomeLandmarkSelect();
    if (micDeviceSelect?.options[0]?.value === '') {
      micDeviceSelect.options[0].textContent = t('hud.defaultMic');
    }
    if (speakerDeviceSelect?.options[0]?.value === '') {
      speakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
    }
    if (speakerTestButton) {
      speakerTestButton.textContent =
        speakerTestButton.dataset.state === 'playing'
          ? t('hud.speakerTestPlaying')
          : t('hud.speakerTest');
    }
  }

  function renderHudMicTestUI({ active, pending, noteText, tone }) {
    if (!micTestToggle) return;
    syncToggleButton(micTestToggle, {
      pressed: active,
      state: pending ? 'pending' : active ? 'on' : 'off',
      label: t('hud.micTest'),
      labelEl: micTestLabel,
      ariaLabel: null,
      describedBy: noteText ? 'mic-test-status' : null,
    });
    if (!micTestStatus) return;
    if (!noteText) {
      micTestStatus.hidden = true;
      micTestStatus.textContent = '';
      delete micTestStatus.dataset.tone;
    } else {
      micTestStatus.hidden = false;
      if (tone) micTestStatus.dataset.tone = tone;
      else delete micTestStatus.dataset.tone;
      micTestStatus.textContent = noteText;
    }
  }

  function renderHudSpeakerStatus() {
    if (!speakerStatus) return;
    const statusKey = getSpeakerStatusKey?.();
    if (!statusKey) {
      speakerStatus.hidden = true;
      speakerStatus.textContent = '';
      delete speakerStatus.dataset.tone;
    } else {
      speakerStatus.hidden = false;
      speakerStatus.dataset.tone = 'warning';
      speakerStatus.textContent = t(statusKey);
    }
  }

  settingsAudioButton?.addEventListener('click', handleAudioToggleClick);
  settingsQuietButton?.addEventListener('click', (event) => {
    setQuietMode(!getQuietMode());
    releaseHudFocus(event);
  });
  settingsDesktopAlertsButton?.addEventListener('click', (event) => {
    void ensureBackgroundAlerts()
      .then((ctrl) => ctrl?.toggleDesktopAlerts())
      .then((result) => {
        updateDesktopAlertsUI();
        if (result?.announceKey) {
          announcer.announcePolite(t(result.announceKey));
        }
      });
    releaseHudFocus(event);
  });
  settingsCaptionsButton?.addEventListener('click', (event) => {
    setLiveCaptionsEnabled(!getLiveCaptionsEnabled());
    releaseHudFocus(event);
  });
  settingsCaptionLanguageSelect?.addEventListener('change', () => {
    onCaptionLanguageChange(settingsCaptionLanguageSelect.value);
  });
  shortcutsButton?.addEventListener('click', (event) => {
    setCharacterShortcuts(!getCharacterShortcutsEnabled(), { persist: true });
    releaseHudFocus(event);
  });
  musicVolumeInput?.addEventListener('input', () => {
    const level = cocoAudio.setMusicVolume(Number(musicVolumeInput.value) / 100);
    const pct = Math.round(level * 100);
    if (musicVolumeValue) musicVolumeValue.textContent = `${pct}%`;
    writeStorage(audioStorageKeys.musicVolume, String(level));
  });
  musicDuckingInput?.addEventListener('change', () => {
    setMusicDuckingEnabled(Boolean(musicDuckingInput.checked));
    writeStorage(musicDuckingStorageKey, String(Boolean(musicDuckingInput.checked)));
    syncMusicDucking();
  });
  sfxVolumeInput?.addEventListener('input', () => {
    const level = cocoAudio.setSfxVolume(Number(sfxVolumeInput.value) / 100);
    const pct = Math.round(level * 100);
    if (sfxVolumeValue) sfxVolumeValue.textContent = `${pct}%`;
    writeStorage(audioStorageKeys.sfxVolume, String(level));
  });
  voiceVolumeInput?.addEventListener('input', () => {
    const num = Number(voiceVolumeInput.value) / 100;
    const nextVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : getVoiceVolume();
    setVoiceVolume(nextVolume);
    getVoice()?.setVolume(nextVolume);
    const pct = Math.round(nextVolume * 100);
    if (voiceVolumeValue) voiceVolumeValue.textContent = `${pct}%`;
    writeStorage(audioStorageKeys.voiceVolume, String(nextVolume));
    activeSpeakerHud.sync();
    syncMusicDucking();
  });
  webcamDeviceSelect?.addEventListener('change', () => {
    const nextId = webcamDeviceSelect.value || '';
    setSavedCameraDeviceId?.(nextId);
    getWebcamRuntime?.()?.handleDeviceChange(nextId);
  });
  bindBlurPrefetchIntent(webcamDeviceSelect, { doc });
  bindBlurPrefetchIntent(webcamPreviewToggle, { doc });
  bindBlurPrefetchIntent(webcamBlurGroup, { focusEvent: 'focusin', doc });
  webcamPreviewToggle?.addEventListener('click', (event) => {
    void ensureWebcamRuntime?.().then((rt) => rt?.toggleSettingsPreview());
    releaseHudFocus(event);
  });
  function syncWebcamBlurButtons(mode) {
    const active = mode === null ? null : mode || 'off';
    if (webcamBlurGroup) {
      const buttons = webcamBlurGroup.querySelectorAll?.('[data-blur-mode]') ?? [];
      for (const btn of buttons) {
        btn.setAttribute(
          'aria-pressed',
          String(active !== null && btn.dataset?.blurMode === active),
        );
      }
    }
    if (webcamSettingsPreviewBadge) {
      const presetKey = active ? getWebcamBackgroundPresetLabelKey(active) : null;
      if (presetKey) {
        webcamSettingsPreviewBadge.textContent = t(presetKey);
        webcamSettingsPreviewBadge.hidden = false;
      } else {
        webcamSettingsPreviewBadge.textContent = '';
        webcamSettingsPreviewBadge.hidden = true;
      }
    }
  }
  function renderWebcamPreviewState(snapshot) {
    if (!snapshot) return;
    const active = snapshot.state === 'on';
    const pending = snapshot.state === 'pending';
    const errorText = snapshot.errorKey ? t(snapshot.errorKey) : '';
    const statusText = pending
      ? t('webcam.previewPending')
      : active
        ? t('webcam.previewActive')
        : '';
    if (webcamPreviewToggle) {
      const describedByIds = [];
      if (statusText && webcamSettingsStatus) {
        describedByIds.push(webcamSettingsStatus.id || 'webcam-settings-status');
      }
      if (errorText && webcamSettingsRecovery) {
        describedByIds.push(webcamSettingsRecovery.id || 'webcam-settings-recovery');
      }
      syncToggleButton(webcamPreviewToggle, {
        pressed: active,
        state: snapshot.state || 'off',
        label: active ? t('arrival.stopCameraPreview') : t('arrival.testCamera'),
        labelEl: webcamPreviewLabel,
        ariaLabel: null,
        describedBy: describedByIds.length > 0 ? describedByIds.join(' ') : null,
      });
    }
    if (webcamSettingsPreview) {
      webcamSettingsPreview.hidden = !active;
    }
    if (webcamSettingsPreviewVideo) {
      const nextStream = active ? (snapshot.stream ?? null) : null;
      if (webcamSettingsPreviewVideo.srcObject !== nextStream) {
        webcamSettingsPreviewVideo.srcObject = nextStream;
      }
      if (nextStream && typeof webcamSettingsPreviewVideo.play === 'function') {
        void webcamSettingsPreviewVideo.play().catch(() => {});
      }
    }
    if (webcamSettingsStatus) {
      webcamSettingsStatus.hidden = !statusText;
      webcamSettingsStatus.textContent = statusText;
    }
    if (webcamSettingsRecovery) {
      webcamSettingsRecovery.hidden = !errorText;
      webcamSettingsRecovery.textContent = errorText;
    }
    if (webcamLowBandwidthInput) {
      webcamLowBandwidthInput.checked = Boolean(snapshot.lowBandwidth);
    }
    if (webcamHideIncomingVideoInput) {
      webcamHideIncomingVideoInput.checked = Boolean(snapshot.hideIncomingVideo);
    }
    syncWebcamBlurButtons(
      snapshot.blurPending || snapshot.blurPaused ? null : snapshot.blurMode || 'off',
    );
  }
  webcamBlurGroup?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-blur-mode]');
    const nextMode = btn?.dataset?.blurMode;
    if (!nextMode) return;
    setSavedWebcamBlur?.(nextMode);
    syncWebcamBlurButtons(nextMode);
    const rt = getWebcamRuntime?.();
    if (rt) {
      void rt.handleBlurModeChange(nextMode);
    }
    releaseHudFocus(event);
  });
  webcamBlurGroup?.addEventListener('keydown', (event) => {
    const key = event?.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    const btn = event.target?.closest?.('[data-blur-mode]');
    if (!btn) return;
    const group = btn.closest?.('[role="group"]');
    const items = Array.from(group?.querySelectorAll?.('[data-blur-mode]') ?? []);
    if (items.length <= 1) return;
    const idx = items.indexOf(btn);
    if (idx < 0) return;
    event.preventDefault?.();
    const nextIdx =
      key === 'Home'
        ? 0
        : key === 'End'
          ? items.length - 1
          : (idx + (key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    items[nextIdx]?.focus?.();
  });
  webcamLowBandwidthInput?.addEventListener('change', () => {
    const next = Boolean(webcamLowBandwidthInput.checked);
    setSavedWebcamLowBandwidth?.(next);
    void getWebcamRuntime?.()?.handleLowBandwidthChange(next);
  });
  webcamHideIncomingVideoInput?.addEventListener('change', () => {
    const next = Boolean(webcamHideIncomingVideoInput.checked);
    setSavedWebcamHideIncomingVideo?.(next);
    getWebcamRuntime?.()?.handleHideIncomingVideoChange(next);
  });
  audioSettings?.addEventListener('toggle', () => {
    if (audioSettings.open) {
      if (webcamLowBandwidthInput) {
        webcamLowBandwidthInput.checked = Boolean(
          getWebcamRuntime?.()
            ? getWebcamRuntime().rtc.lowBandwidth
            : getSavedWebcamLowBandwidth?.(),
        );
      }
      if (webcamHideIncomingVideoInput) {
        webcamHideIncomingVideoInput.checked = Boolean(
          getWebcamRuntime?.()
            ? getWebcamRuntime().rtc.hideIncomingVideo
            : getSavedWebcamHideIncomingVideo?.(),
        );
      }
      const rt = getWebcamRuntime?.();
      syncWebcamBlurButtons(
        rt
          ? rt.rtc.blurPending || rt.rtc.blurPaused
            ? null
            : rt.rtc.blurMode
          : getSavedWebcamBlur?.(),
      );
      void refreshCameraDevices?.();
    } else {
      getWebcamRuntime?.()?.stopSettingsPreview({ clearError: false });
    }
  });
  lookSensitivityInput?.addEventListener('input', () => {
    const nextSensitivity = clampLookSensitivity(Number(lookSensitivityInput.value) / 100);
    setLookSensitivity(nextSensitivity);
    getWorld()?.setLookConfig({ sensitivity: nextSensitivity });
    const pct = Math.round(nextSensitivity * 100);
    if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
    saveCameraSettings(getLocalStorage(), { sensitivity: nextSensitivity });
  });
  invertYInput?.addEventListener('change', () => {
    const nextInvertY = Boolean(invertYInput.checked);
    setInvertY(nextInvertY);
    getWorld()?.setLookConfig({ invertY: nextInvertY });
    saveCameraSettings(getLocalStorage(), { invertY: nextInvertY });
  });
  micModeSelect?.addEventListener('change', () => {
    applyMicModeSelection(micModeSelect.value);
  });
  micDeviceSelect?.addEventListener('change', () => {
    applyMicDeviceSelection(micDeviceSelect.value);
  });
  micTestToggle?.addEventListener('click', async () => {
    const socket = getSocket();
    const voiceInitPromise =
      getVoiceInitPromise() ??
      (getSelf() || socket
        ? initVoiceForConnection(socket, {
            trigger: micTestToggle,
            onRetry: () => micTestToggle?.click(),
          })
        : null);
    const controller = getVoice() ?? (voiceInitPromise ? await voiceInitPromise : null);
    if (controller && getSelf() && controller === getVoice()) void controller.toggleTest();
  });
  voiceEchoCancellationInput?.addEventListener('change', () => {
    applyAudioProcessingChange('echoCancellation', voiceEchoCancellationInput.checked);
  });
  voiceNoiseSuppressionInput?.addEventListener('change', () => {
    applyAudioProcessingChange('noiseSuppression', voiceNoiseSuppressionInput.checked);
  });
  voiceAutoGainControlInput?.addEventListener('change', () => {
    applyAudioProcessingChange('autoGainControl', voiceAutoGainControlInput.checked);
  });
  speakerDeviceSelect?.addEventListener('change', () => {
    void applyOutputDevice(speakerDeviceSelect.value);
  });
  speakerTestButton?.addEventListener('click', () => {
    void runSpeakerTest();
  });
  graphicsPresetSelect?.addEventListener('change', () => {
    const nextGraphics = saveGraphicsSettings(
      { preset: graphicsPresetSelect.value },
      getLocalStorage(),
    );
    setGraphicsSettings(nextGraphics);
    syncGraphicsControls();
    getWorld()?.setGraphicsQuality(nextGraphics);
  });
  graphicsBloomInput?.addEventListener('change', () => {
    const nextGraphics = saveGraphicsSettings(
      {
        preset: getGraphicsSettings().preset,
        bloom: graphicsBloomInput.checked,
      },
      getLocalStorage(),
    );
    setGraphicsSettings(nextGraphics);
    syncGraphicsControls();
    getWorld()?.setGraphicsQuality(nextGraphics);
  });
  settingsHomeLandmarkSelect?.addEventListener('change', () => {
    setHomeSpotId(settingsHomeLandmarkSelect.value || null, { persist: true, announce: true });
    syncHomeLandmarkControls();
  });
  settingsGoHomeButton?.addEventListener('click', (event) => {
    const spotId = getHomeSpotId?.();
    if (!spotId) return;
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    if (requestTeleport({ targetType: 'spot', spotId })) {
      overlayManager.close('audio-settings', { reason });
    }
  });
  settingsRespawnButton?.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    if (requestTeleport({ targetType: 'spawn' })) {
      overlayManager.close('audio-settings', { reason });
    }
  });
  settingsCameraButton?.addEventListener('click', (event) => {
    toggleCameraView();
    releaseHudFocus(event);
  });
  settingsPhotoButton?.addEventListener('click', (event) => {
    const reason = event.detail === 0 ? 'keyboard' : 'pointer';
    setPhotoMode(!getPhotoMode(), {
      reason,
      opener: reason === 'keyboard' ? audioSettingsSummary : null,
    });
  });
  controlsHelpToggle?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('controls-help', { opener: audioSettingsSummary });
  });
  onboardingReplayToggle?.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    overlayManager.close('audio-settings', { reason });
    soloBannerController.dismiss();
    clearDeferredOnboarding();
    void ensureOnboardingChecklist({ trigger: audioSettingsSummary }).then((ctrl) => {
      if (ctrl && getSelf()) {
        ctrl.replay();
        getOnboardingBodyScrollObserver()?.sync();
      }
    });
    if (reason === 'pointer') {
      releaseHudFocus(event);
    }
  });

  const pttKeyController = createPttKeyController({
    root: popoverEl,
    isVisible: () => {
      const mode = getSavedMicMode();
      return !coarsePointer.matches && (mode === 'ptt' || mode === 'ptm');
    },
    getMicMode: getSavedMicMode,
    getActiveKey: getActivePttKey,
    getMigrationNotice: getPttMigrationNotice,
    onSelectKey: applyPttKeySelection,
    onReleasePtt: () => {
      getVoice()?.setPushToTalk(false);
      getVoice()?.setPushToMute(false);
    },
    t,
    announcer,
  });

  syncVolumeControls();
  syncCameraControls();
  syncGraphicsControls();
  syncAudioProcessingControls();
  syncHudMicModeOptionLabel();
  updateAudioButton();
  updateQuietModeUI();
  updateLiveCaptionsUI();
  if (getBackgroundAlerts()) {
    updateDesktopAlertsUI();
  } else {
    void ensureBackgroundAlerts().then(() => updateDesktopAlertsUI());
  }
  updateShortcutsUI();
  updateCameraUI();
  syncSettingsPhotoButton();
  populateHomeLandmarkSelect();
  syncSettingsRespawnDisabled();
  if (speakerDeviceSelect && speakerUnsupported) {
    const supported = Boolean(cocoAudio.supportsOutputDevice);
    speakerDeviceSelect.hidden = !supported;
    speakerUnsupported.hidden = supported;
  }
  if (speakerTestButton) {
    speakerTestButton.textContent =
      speakerTestButton.dataset.state === 'playing'
        ? t('hud.speakerTestPlaying')
        : t('hud.speakerTest');
  }
  renderMicTestUI({ announce: false });
  renderSpeakerStatus({ announce: false });

  return {
    pttKeyController,
    getControlsHelpToggle: () => controlsHelpToggle,
    getNavPadToggle: () => navPadToggle,
    getSettingsPhotoButton: () => settingsPhotoButton,
    getMicTestToggle: () => micTestToggle,
    getOnboardingReplayToggle: () => onboardingReplayToggle,
    attachMotionButton,
    renderMusicDuckingStatus,
    syncVolumeControls,
    syncCameraControls,
    syncGraphicsControls,
    syncAudioProcessingControls,
    syncHudMicModeOptionLabel,
    updateAudioButton,
    updateQuietModeUI,
    updateLiveCaptionsUI,
    updateDesktopAlertsUI,
    updateShortcutsUI,
    updateCameraUI,
    syncSettingsPhotoButton,
    syncHomeLandmarkControls,
    syncSettingsRespawnDisabled,
    refreshLocaleDefaults,
    renderMicLevel: (level, options) => hudMicLevelRenderer.render(level, options),
    flushMicLevel: () => hudMicLevelRenderer.flush(),
    resetMicLevel: () => hudMicLevelRenderer.reset(),
    renderHudMicTestUI,
    renderHudSpeakerStatus,
    setHudSpeakerDeviceValue: (value) => {
      if (speakerDeviceSelect) speakerDeviceSelect.value = value;
    },
    setHudMicDeviceValue: (value) => {
      if (micDeviceSelect) micDeviceSelect.value = value;
    },
    setHudSpeakerSupport: (supported) => {
      if (speakerDeviceSelect) speakerDeviceSelect.hidden = !supported;
      if (speakerUnsupported) speakerUnsupported.hidden = supported;
    },
    populateHudMicDevices: (devices, defaultLabel, activeId) => {
      if (!micDeviceSelect) return;
      populateAudioDeviceSelect(micDeviceSelect, devices, defaultLabel, activeId);
    },
    populateHudOutputDevices: (devices, defaultLabel, activeId) => {
      if (!speakerDeviceSelect) return;
      populateAudioDeviceSelect(speakerDeviceSelect, devices, defaultLabel, activeId);
    },
    setHudSpeakerTestButtonState: (playing, label) => {
      if (!speakerTestButton) return;
      if (playing) speakerTestButton.dataset.state = 'playing';
      else delete speakerTestButton.dataset.state;
      speakerTestButton.textContent = label;
    },
    setMicModeValue: (mode) => {
      if (micModeSelect) micModeSelect.value = mode;
    },
    renderWebcamPreviewState,
  };
}
