import {
  copyTextToClipboard,
  formatDiagnosticsSnapshot,
  sanitizeDiagnosticsSnapshot,
} from './diagnostics.js';
import { createBackgroundInertController } from './focus.js';

export const CONTROLS_HELP_MODAL_HTML = `<div id="controls-help-modal" class="help-modal" role="dialog" aria-modal="true" aria-labelledby="controls-help-title" hidden>
  <div id="controls-help-backdrop" class="help-modal-backdrop"></div>
  <div class="help-modal-shell">
    <header class="help-modal-header">
      <div class="help-modal-heading">
        <p class="eyebrow help-modal-eyebrow" data-i18n="help.eyebrow">LAND OF THE DEAD · REFERENCE</p>
        <h2 id="controls-help-title" data-i18n="help.title">Controls &amp; Shortcuts</h2>
      </div>
      <div class="help-modal-actions">
        <span class="help-shortcut-pill" aria-hidden="true">? / H / Esc</span>
        <button id="controls-help-close" type="button" class="map-icon-btn" aria-label="Close controls help" data-i18n-aria-label="help.closeAria">
          <svg aria-hidden="true"><use href="#icon-close"/></svg>
        </button>
      </div>
    </header>

    <div class="help-tabs" role="tablist" aria-label="Control schemes" data-i18n-aria-label="help.tabsAria">
      <button id="controls-tab-keyboard" type="button" class="help-tab-btn is-active" role="tab" aria-selected="true" aria-controls="controls-panel-keyboard" data-i18n="help.tabKeyboard">Keyboard &amp; Mouse</button>
      <button id="controls-tab-touch" type="button" class="help-tab-btn" role="tab" aria-selected="false" aria-controls="controls-panel-touch" tabindex="-1" data-i18n="help.tabTouch">Touch &amp; Mobile</button>
      <button id="controls-tab-diagnostics" type="button" class="help-tab-btn" role="tab" aria-selected="false" aria-controls="controls-panel-diagnostics" tabindex="-1" data-i18n="help.tabDiagnostics">Diagnostics</button>
    </div>

    <div id="controls-panel-keyboard" class="help-modal-body" role="tabpanel" aria-labelledby="controls-tab-keyboard" tabindex="0">
      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupMovement">Movement &amp; Look</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>
              <span class="help-desc" data-i18n="help.kbWalk">Walk</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>Shift</kbd></span>
              <span class="help-desc" data-i18n="help.kbRun">Run</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="controls.arrows">Arrows</kbd></span>
              <span class="help-desc" data-i18n="help.kbTurn">Turn &amp; move</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>PgUp</kbd><span class="help-sep">/</span><kbd>PgDn</kbd><span class="help-sep">/</span><kbd>Home</kbd></span>
              <span class="help-desc" data-i18n="help.kbTilt">Tilt &amp; level view</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keyClickGround">Click ground</kbd></span>
              <span class="help-desc" data-i18n="help.kbClickWalk">Walk to spot (double-click to run)</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keyDrag">Drag</kbd></span>
              <span class="help-desc" data-i18n="help.kbLook">Look around</span>
            </li>
          </ul>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupActions">Actions &amp; Emotes</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd>E</kbd></span>
              <span class="help-desc" data-i18n="help.kbInteract">Interact</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>Q</kbd><span class="help-sep">/</span><kbd data-i18n="help.keyWheel">Wheel</kbd></span>
              <span class="help-desc" data-i18n="help.kbCycle">Cycle nearby actions</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>1 – 4</kbd></span>
              <span class="help-desc" data-i18n="help.kbEmotes">Wave, Clap, Cheer, Heart</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>5</kbd></span>
              <span class="help-desc" data-i18n="help.kbRaiseHand">Raise or lower hand</span>
            </li>
          </ul>
        </section>
      </div>

      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupCamera">Camera &amp; Photo</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd>C</kbd></span>
              <span class="help-desc" data-i18n="help.kbCamera">1st / 3rd person view</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keyWheel">Wheel</kbd><span class="help-sep">/</span><kbd>+</kbd><span class="help-sep">/</span><kbd>-</kbd></span>
              <span class="help-desc" data-i18n="help.kbZoom">Zoom camera / 1st person</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>P</kbd></span>
              <span class="help-desc" data-i18n="help.kbPhoto">Photo mode</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>Space</kbd><span class="help-sep">/</span><kbd>Enter</kbd></span>
              <span class="help-desc" data-i18n="help.kbShutter">Take photo snapshot</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="photo.selfieOrbit">Selfie Orbit</kbd></span>
              <span class="help-desc" data-i18n="help.kbSelfie">Orbit avatar in photo mode</span>
            </li>
          </ul>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupVoiceChat">Voice &amp; Chat</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd>V</kbd></span>
              <span class="help-desc" data-i18n="help.kbMic">Toggle mic</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keyHoldB">Hold B</kbd></span>
              <span class="help-desc" data-i18n="help.kbPtt">Push-to-talk</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>Enter</kbd></span>
              <span class="help-desc" data-i18n="help.kbChat">Open plaza chat</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>Esc</kbd></span>
              <span class="help-desc" data-i18n="help.kbEsc">Close overlay or clear DM</span>
            </li>
          </ul>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupMapHelp">Map &amp; Help</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd>M</kbd></span>
              <span class="help-desc" data-i18n="help.kbMap">District Map</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd>?</kbd><span class="help-sep">/</span><kbd>H</kbd></span>
              <span class="help-desc" data-i18n="help.kbHelp">Controls &amp; shortcuts</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keySettingsRespawn">Settings · Respawn</kbd></span>
              <span class="help-desc" data-i18n="help.respawnDesc">Return to arrival</span>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <div id="controls-panel-touch" class="help-modal-body" role="tabpanel" aria-labelledby="controls-tab-touch" tabindex="0" hidden>
      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupTouchNav">Touch Navigation</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchStick">Left Stick</kbd></span>
              <span class="help-desc" data-i18n="help.touchWalkRun">Walk &amp; push farther to run</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="touch.modeTapPad">Tap pad</kbd></span>
              <span class="help-desc" data-i18n="help.touchTapPad">Switch to directional pad</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchTapGround">Tap ground</kbd></span>
              <span class="help-desc" data-i18n="help.touchTapWalk">Walk to spot (double-tap to run)</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchDrag">Drag Scene</kbd></span>
              <span class="help-desc" data-i18n="help.kbLook">Look around</span>
            </li>
          </ul>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupActions">Actions &amp; Emotes</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchPrompt">Tap Prompt</kbd></span>
              <span class="help-desc" data-i18n="help.touchInteract">Interact or cycle nearby actions</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchEmoteBar">Emote Bar</kbd></span>
              <span class="help-desc" data-i18n="help.kbEmotes">Wave, Clap, Cheer, Heart</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="emote.raiseHand">Raise hand</kbd></span>
              <span class="help-desc" data-i18n="help.kbRaiseHand">Raise or lower hand</span>
            </li>
          </ul>
        </section>
      </div>

      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupCamera">Camera &amp; Photo</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchCamera">1st / 3rd</kbd></span>
              <span class="help-desc" data-i18n="help.kbCamera">1st / 3rd person view</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchPinch">Pinch</kbd><span class="help-sep">/</span><kbd data-i18n="touch.modeTapPad">Tap pad</kbd></span>
              <span class="help-desc" data-i18n="help.touchPinchZoom">Zoom camera / 1st person</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="hud.photoMode">Photo</kbd></span>
              <span class="help-desc" data-i18n="help.touchPhoto">Photo mode, shutter &amp; Selfie Orbit</span>
            </li>
          </ul>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.groupTouchSocial">Voice, Chat &amp; Map</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.touchVoiceChat">Mic / Chat</kbd></span>
              <span class="help-desc" data-i18n="help.touchSocialDesc">Toggle mic or send plaza &amp; direct messages</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="map.modalTitle">District Map</kbd></span>
              <span class="help-desc" data-i18n="help.touchMapDesc">Tap mini-map for pins, waypoints &amp; warp</span>
            </li>
            <li class="help-row">
              <span class="help-keys"><kbd data-i18n="help.keySettingsRespawn">Settings · Respawn</kbd></span>
              <span class="help-desc" data-i18n="help.respawnDesc">Return to arrival</span>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <div id="controls-panel-diagnostics" class="help-modal-body" role="tabpanel" aria-labelledby="controls-tab-diagnostics" tabindex="0" hidden>
      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.diagnosticsSnapshotTitle">Live Session Diagnostics</h3>
          <ul class="help-list">
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsRoom">Room</span>
              <span id="diagnostics-room" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsConnection">Connection</span>
              <span id="diagnostics-connection" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsVoice">Voice</span>
              <span id="diagnostics-voice" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsMicPermission">Mic permission</span>
              <span id="diagnostics-mic-permission" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsGraphics">Graphics</span>
              <span id="diagnostics-graphics" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsRenderer">WebGL renderer</span>
              <span id="diagnostics-renderer" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsViewport">Viewport</span>
              <span id="diagnostics-viewport" class="help-diag-val">unknown</span>
            </li>
            <li class="help-row">
              <span class="help-desc" data-i18n="help.diagnosticsLocale">Locale</span>
              <span id="diagnostics-locale" class="help-diag-val">unknown</span>
            </li>
          </ul>
        </section>
      </div>

      <div class="help-col">
        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.diagnosticsActionsTitle">Troubleshooting Actions</h3>
          <p class="help-diag-note" data-i18n="help.diagnosticsPrivacyNote">Copied diagnostics exclude visitor names, chat messages, IP addresses, and invite or session tokens.</p>
          <div class="help-diag-actions">
            <button id="diagnostics-copy" type="button" class="help-diag-btn help-diag-btn-primary" data-i18n="help.diagnosticsCopy">Copy diagnostics</button>
            <button id="diagnostics-reload" type="button" class="help-diag-btn" data-i18n="help.diagnosticsReload">Reload page</button>
          </div>
          <p id="diagnostics-copy-status" class="help-diag-status" hidden></p>
        </section>

        <section class="help-card">
          <h3 class="help-card-title" data-i18n="help.diagnosticsGuideTitle">Quick Recovery Checklist</h3>
          <ul class="help-diag-tips">
            <li data-i18n="help.diagnosticsTipAudio">No audio or mic? Check browser site permissions and run Audio check in Settings.</li>
            <li data-i18n="help.diagnosticsTipGraphics">Low FPS or visual glitches? Lower Graphics quality or disable Bloom in Settings -&gt; Display.</li>
            <li data-i18n="help.diagnosticsTipConnection">Stuck loading or disconnected? Copy diagnostics for support, then reload the page.</li>
          </ul>
        </section>
      </div>
    </div>

    <footer class="help-modal-footer">
      <p data-i18n="help.footerTip">Tip: Open Controls &amp; help anytime from Settings on desktop or mobile.</p>
    </footer>
  </div>
</div>`;

export function mountControlsHelpModal(container, doc = document) {
  const existing = doc.getElementById('controls-help-modal');
  if (existing) return existing;
  const tpl = doc.createElement('template');
  tpl.innerHTML = CONTROLS_HELP_MODAL_HTML;
  const modal = tpl.content.firstElementChild;
  container.append(modal);
  return modal;
}

const HELP_TAB_ORDER = ['keyboard', 'touch', 'diagnostics'];

export function createControlsHelpModal({
  container,
  doc = document,
  isOpen,
  onClose,
  wireFocusTrap,
  getDiagnostics = null,
  copyText = null,
  reload = () => window.location.reload(),
  announcer = null,
  t = (key) => key,
}) {
  const modal = mountControlsHelpModal(container, doc);
  const backdrop = doc.getElementById('controls-help-backdrop');
  const closeBtn = doc.getElementById('controls-help-close');
  const tabKeyboard = doc.getElementById('controls-tab-keyboard');
  const tabTouch = doc.getElementById('controls-tab-touch');
  const tabDiagnostics = doc.getElementById('controls-tab-diagnostics');
  const panelKeyboard = doc.getElementById('controls-panel-keyboard');
  const panelTouch = doc.getElementById('controls-panel-touch');
  const panelDiagnostics = doc.getElementById('controls-panel-diagnostics');
  const copyBtn = doc.getElementById('diagnostics-copy');
  const copyStatusEl = doc.getElementById('diagnostics-copy-status');
  const reloadBtn = doc.getElementById('diagnostics-reload');
  const diagEls = {
    room: doc.getElementById('diagnostics-room'),
    connection: doc.getElementById('diagnostics-connection'),
    voice: doc.getElementById('diagnostics-voice'),
    micPermission: doc.getElementById('diagnostics-mic-permission'),
    graphics: doc.getElementById('diagnostics-graphics'),
    renderer: doc.getElementById('diagnostics-renderer'),
    viewport: doc.getElementById('diagnostics-viewport'),
    locale: doc.getElementById('diagnostics-locale'),
  };

  const tabMap = {
    keyboard: { btn: tabKeyboard, panel: panelKeyboard },
    touch: { btn: tabTouch, panel: panelTouch },
    diagnostics: { btn: tabDiagnostics, panel: panelDiagnostics },
  };
  let activeTab = 'keyboard';
  let copyStatusKey = null;

  function refreshDiagnostics() {
    const snapshot = sanitizeDiagnosticsSnapshot(getDiagnostics?.() ?? {});
    const bloomLabel =
      snapshot.bloom === null ? 'unknown' : snapshot.bloom ? 'bloom on' : 'bloom off';
    const webglLabel =
      snapshot.webgl2 === null ? '' : snapshot.webgl2 ? ' (WebGL 2)' : ' (No WebGL 2)';
    if (diagEls.room) diagEls.room.textContent = snapshot.roomId;
    if (diagEls.connection) diagEls.connection.textContent = snapshot.connectionState;
    if (diagEls.voice) diagEls.voice.textContent = snapshot.voiceStatus;
    if (diagEls.micPermission) diagEls.micPermission.textContent = snapshot.micPermission;
    if (diagEls.graphics) diagEls.graphics.textContent = `${snapshot.graphicsTier} · ${bloomLabel}`;
    if (diagEls.renderer) diagEls.renderer.textContent = `${snapshot.renderer}${webglLabel}`;
    if (diagEls.viewport) diagEls.viewport.textContent = snapshot.viewport;
    if (diagEls.locale) diagEls.locale.textContent = snapshot.locale;
    if (copyStatusEl && copyStatusKey) {
      copyStatusEl.textContent = t(copyStatusKey);
    }
    return snapshot;
  }

  function setTab(tab) {
    const resolved = HELP_TAB_ORDER.includes(tab) ? tab : 'keyboard';
    activeTab = resolved;
    for (const id of HELP_TAB_ORDER) {
      const entry = tabMap[id];
      const active = id === resolved;
      entry.btn?.classList.toggle('is-active', active);
      entry.btn?.setAttribute('aria-selected', String(active));
      if (entry.btn) entry.btn.tabIndex = active ? 0 : -1;
      if (entry.panel) entry.panel.hidden = !active;
    }
    if (resolved === 'diagnostics') {
      refreshDiagnostics();
    }
  }

  closeBtn.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    onClose(reason);
  });
  backdrop.addEventListener('click', () => {
    onClose('pointer');
  });
  for (const id of HELP_TAB_ORDER) {
    const tabBtn = tabMap[id].btn;
    if (!tabBtn) continue;
    tabBtn.addEventListener('click', () => setTab(id));
    tabBtn.addEventListener('keydown', (event) => {
      const currentIdx = HELP_TAB_ORDER.indexOf(id);
      let nextIdx = -1;
      if (event.key === 'ArrowRight') {
        nextIdx = (currentIdx + 1) % HELP_TAB_ORDER.length;
      } else if (event.key === 'ArrowLeft') {
        nextIdx = (currentIdx + HELP_TAB_ORDER.length - 1) % HELP_TAB_ORDER.length;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = HELP_TAB_ORDER.length - 1;
      }
      if (nextIdx < 0) return;
      event.preventDefault();
      const nextTab = HELP_TAB_ORDER[nextIdx];
      setTab(nextTab);
      tabMap[nextTab].btn?.focus({ preventScroll: true });
    });
  }
  copyBtn?.addEventListener('click', async () => {
    const snapshot = refreshDiagnostics();
    const formatted = formatDiagnosticsSnapshot(snapshot);
    const copied = copyText
      ? Boolean(await copyText(formatted))
      : await copyTextToClipboard(formatted, { doc });
    copyStatusKey = copied ? 'help.diagnosticsCopied' : 'help.diagnosticsCopyFailed';
    const statusText = t(copyStatusKey);
    if (copyStatusEl) {
      copyStatusEl.textContent = statusText;
      copyStatusEl.hidden = false;
    }
    announcer?.announcePolite?.(statusText);
  });
  reloadBtn?.addEventListener('click', () => {
    reload();
  });
  wireFocusTrap?.(modal, { isOpen });
  const backgroundInert = createBackgroundInertController(modal, { levels: 2 });

  return {
    modal,
    setTab,
    getActiveTab: () => activeTab,
    refreshDiagnostics,
    open(tab) {
      copyStatusKey = null;
      if (copyStatusEl) {
        copyStatusEl.textContent = '';
        copyStatusEl.hidden = true;
      }
      setTab(tab);
      modal.hidden = false;
      backgroundInert.setActive(true);
      closeBtn.focus({ preventScroll: true });
    },
    close() {
      backgroundInert.setActive(false);
      modal.hidden = true;
    },
  };
}
