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

export function createControlsHelpModal({
  container,
  doc = document,
  isOpen,
  onClose,
  wireFocusTrap,
}) {
  const modal = mountControlsHelpModal(container, doc);
  const backdrop = doc.getElementById('controls-help-backdrop');
  const closeBtn = doc.getElementById('controls-help-close');
  const tabKeyboard = doc.getElementById('controls-tab-keyboard');
  const tabTouch = doc.getElementById('controls-tab-touch');
  const panelKeyboard = doc.getElementById('controls-panel-keyboard');
  const panelTouch = doc.getElementById('controls-panel-touch');

  function setTab(tab) {
    const isTouch = tab === 'touch';
    tabKeyboard.classList.toggle('is-active', !isTouch);
    tabKeyboard.setAttribute('aria-selected', String(!isTouch));
    tabKeyboard.tabIndex = isTouch ? -1 : 0;
    tabTouch.classList.toggle('is-active', isTouch);
    tabTouch.setAttribute('aria-selected', String(isTouch));
    tabTouch.tabIndex = isTouch ? 0 : -1;
    panelKeyboard.hidden = isTouch;
    panelTouch.hidden = !isTouch;
  }

  closeBtn.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    onClose(reason);
  });
  backdrop.addEventListener('click', () => {
    onClose('pointer');
  });
  tabKeyboard.addEventListener('click', () => setTab('keyboard'));
  tabTouch.addEventListener('click', () => setTab('touch'));
  for (const tabBtn of [tabKeyboard, tabTouch]) {
    tabBtn.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const nextTab = tabBtn === tabKeyboard ? 'touch' : 'keyboard';
      setTab(nextTab);
      (nextTab === 'touch' ? tabTouch : tabKeyboard).focus({ preventScroll: true });
    });
  }
  wireFocusTrap?.(modal, { isOpen });

  return {
    modal,
    setTab,
    open(tab) {
      setTab(tab);
      modal.hidden = false;
      closeBtn.focus({ preventScroll: true });
    },
    close() {
      modal.hidden = true;
    },
  };
}
