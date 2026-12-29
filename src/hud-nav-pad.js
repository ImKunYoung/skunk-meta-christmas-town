import { syncNavZoomButtons } from './hud-controls.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import { getLocale } from './i18n-core.js';

export const NAV_PAD_HTML = `<section id="nav-pad" class="nav-pad plaque" aria-label="Navigation pad" data-i18n-aria-label="navPad.ariaLabel" hidden>
  <header class="nav-pad-header">
    <span class="eyebrow" data-i18n="navPad.title">NAVIGATION PAD</span>
    <button id="nav-pad-close" type="button" class="button-quiet nav-pad-close" aria-label="Close navigation pad" data-i18n-aria-label="navPad.closeAria">×</button>
  </header>
  <div class="nav-pad-groups">
    <div class="nav-group" role="group" aria-label="Look controls" data-i18n-aria-label="navPad.lookGroupAria">
      <span class="nav-group-label" data-i18n="navPad.look">Look</span>
      <div class="nav-grid">
        <button type="button" class="button-quiet nav-btn nav-up" data-nav-action="look-up" aria-label="Look up" data-i18n-aria-label="navPad.lookUpAria" title="Look up (PageUp)" data-i18n-title="navPad.lookUpTitle">▲</button>
        <button type="button" class="button-quiet nav-btn nav-left" data-nav-action="turn-left" aria-label="Turn left" data-i18n-aria-label="navPad.turnLeftAria" title="Turn left (ArrowLeft)" data-i18n-title="navPad.turnLeftTitle">↺</button>
        <button type="button" class="button-quiet nav-btn nav-center" data-nav-action="level-view" aria-label="Level view" data-i18n-aria-label="navPad.levelViewAria" title="Level view (Home)" data-i18n-title="navPad.levelViewTitle">◎</button>
        <button type="button" class="button-quiet nav-btn nav-right" data-nav-action="turn-right" aria-label="Turn right" data-i18n-aria-label="navPad.turnRightAria" title="Turn right (ArrowRight)" data-i18n-title="navPad.turnRightTitle">↻</button>
        <button type="button" class="button-quiet nav-btn nav-down" data-nav-action="look-down" aria-label="Look down" data-i18n-aria-label="navPad.lookDownAria" title="Look down (PageDown)" data-i18n-title="navPad.lookDownTitle">▼</button>
      </div>
    </div>
    <div class="nav-group" role="group" aria-label="Movement controls" data-i18n-aria-label="navPad.moveGroupAria">
      <span class="nav-group-label" data-i18n="navPad.move">Move</span>
      <div class="nav-grid">
        <button type="button" class="button-quiet nav-btn nav-up" data-nav-action="move-forward" aria-label="Move forward" data-i18n-aria-label="navPad.moveForwardAria" title="Move forward (W / Up)" data-i18n-title="navPad.moveForwardTitle">▲</button>
        <button type="button" class="button-quiet nav-btn nav-left" data-nav-action="strafe-left" aria-label="Strafe left" data-i18n-aria-label="navPad.strafeLeftAria" title="Strafe left (A)" data-i18n-title="navPad.strafeLeftTitle">◀</button>
        <button id="nav-run-toggle" type="button" class="button-quiet nav-btn nav-center nav-run" aria-pressed="false" aria-label="Toggle run speed" data-i18n-aria-label="navPad.runAria" title="Toggle run speed" data-i18n-title="navPad.runAria" data-i18n="navPad.run">Run</button>
        <button type="button" class="button-quiet nav-btn nav-right" data-nav-action="strafe-right" aria-label="Strafe right" data-i18n-aria-label="navPad.strafeRightAria" title="Strafe right (D)" data-i18n-title="navPad.strafeRightTitle">▶</button>
        <button type="button" class="button-quiet nav-btn nav-down" data-nav-action="move-back" aria-label="Move back" data-i18n-aria-label="navPad.moveBackAria" title="Move back (S / Down)" data-i18n-title="navPad.moveBackTitle">▼</button>
      </div>
    </div>
    <div class="nav-group nav-group-zoom" role="group" aria-label="Zoom controls" data-i18n-aria-label="navPad.zoomGroupAria">
      <span class="nav-group-label" data-i18n="navPad.zoom">Zoom</span>
      <div class="nav-zoom-stack">
        <button id="nav-zoom-in" type="button" class="button-quiet nav-btn nav-zoom-btn" data-nav-action="zoom-in" aria-label="Zoom in" data-i18n-aria-label="navPad.zoomInAria" title="Zoom in (+)" data-i18n-title="navPad.zoomInTitle">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-plus"/></svg>
        </button>
        <button id="nav-zoom-out" type="button" class="button-quiet nav-btn nav-zoom-btn" data-nav-action="zoom-out" aria-label="Zoom out" data-i18n-aria-label="navPad.zoomOutAria" title="Zoom out (-)" data-i18n-title="navPad.zoomOutTitle">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-minus"/></svg>
        </button>
      </div>
    </div>
  </div>
</section>`;

export function mountNavPad(hudRoot = null, doc = document) {
  return mountTemplateRoot({
    container: hudRoot,
    containerId: 'hud',
    existingId: 'nav-pad',
    html: NAV_PAD_HTML,
    anchorId: 'touch-controls',
    doc,
  });
}

export function createHudNavPadController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    get,
    hud,
    chatInput,
    navInput,
    holdDelayMs,
    padTapYaw,
    padTapPitch,
    padTapStep,
    applyStaticLocale,
    getSelf,
    applyTurn,
    resetCameraPitch,
    stepWorldZoom,
    overlayManager,
    releaseHudFocus,
  } = bridge;

  const navPad = mountNavPad(hud, doc);
  if (navPad && getLocale() !== 'en') {
    applyStaticLocale(navPad);
  }
  const navPadClose = get('nav-pad-close');
  const navRunToggle = get('nav-run-toggle');
  const navZoomIn = get('nav-zoom-in');
  const navZoomOut = get('nav-zoom-out');
  const navPadButtons = navPad ? Array.from(navPad.querySelectorAll('[data-nav-action]')) : [];

  function setPadRun(enabled) {
    navInput.padRun = Boolean(enabled);
    navRunToggle?.setAttribute('aria-pressed', String(navInput.padRun));
  }

  function releasePadHold(pointerId) {
    const hold = navInput.holds.get(pointerId);
    if (!hold) return;
    clearTimeout(hold.timer);
    navInput.holds.delete(pointerId);
    navInput.held.delete(hold.action);
    delete hold.button.dataset.active;
    if (hold.continuous) {
      navInput.suppressClickButton = hold.button;
    }
    try {
      if (hold.button.hasPointerCapture?.(pointerId)) hold.button.releasePointerCapture(pointerId);
    } catch {}
  }

  function releasePadHolds() {
    for (const pointerId of Array.from(navInput.holds.keys())) releasePadHold(pointerId);
    navInput.held.clear();
    navInput.pendingWalk = null;
    navInput.suppressClickButton = null;
    for (const btn of navPadButtons) delete btn.dataset.active;
  }

  function runPadStep(action) {
    if (!getSelf()) return;
    switch (action) {
      case 'turn-left':
        applyTurn(-padTapYaw, 0);
        break;
      case 'turn-right':
        applyTurn(padTapYaw, 0);
        break;
      case 'look-up':
        applyTurn(0, padTapPitch);
        break;
      case 'look-down':
        applyTurn(0, -padTapPitch);
        break;
      case 'level-view':
        resetCameraPitch();
        break;
      case 'move-forward':
        navInput.pendingWalk = { forward: 1, right: 0, remaining: padTapStep };
        break;
      case 'move-back':
        navInput.pendingWalk = { forward: -1, right: 0, remaining: padTapStep };
        break;
      case 'strafe-left':
        navInput.pendingWalk = { forward: 0, right: -1, remaining: padTapStep };
        break;
      case 'strafe-right':
        navInput.pendingWalk = { forward: 0, right: 1, remaining: padTapStep };
        break;
      case 'zoom-in':
        stepWorldZoom(-1);
        break;
      case 'zoom-out':
        stepWorldZoom(1);
        break;
    }
  }

  navPadClose?.addEventListener('click', (event) => {
    const reason = event.detail > 0 ? 'pointer' : 'keyboard';
    overlayManager.close('nav-pad', { reason });
  });
  navRunToggle?.addEventListener('click', (event) => {
    setPadRun(!navInput.padRun);
    releaseHudFocus(event);
  });
  for (const btn of navPadButtons) {
    const action = btn.dataset.navAction;
    btn.addEventListener('pointerdown', (event) => {
      if (
        !getSelf() ||
        event.button !== 0 ||
        action === 'level-view' ||
        action === 'zoom-in' ||
        action === 'zoom-out'
      ) {
        return;
      }
      navInput.suppressClickButton = null;
      if (doc?.activeElement === chatInput) chatInput.blur();
      try {
        btn.setPointerCapture?.(event.pointerId);
      } catch {}
      const hold = {
        button: btn,
        action,
        continuous: false,
        timer: setTimeout(() => {
          if (!navInput.holds.has(event.pointerId)) return;
          hold.continuous = true;
          navInput.pendingWalk = null;
          navInput.held.add(action);
          btn.dataset.active = 'true';
        }, holdDelayMs),
      };
      navInput.holds.set(event.pointerId, hold);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      btn.addEventListener(type, (event) => releasePadHold(event.pointerId));
    }
    btn.addEventListener('click', () => {
      if (navInput.suppressClickButton === btn) {
        navInput.suppressClickButton = null;
        return;
      }
      runPadStep(action);
    });
  }

  setPadRun(navInput.padRun);

  return {
    element: navPad,
    focusClose: () => navPadClose?.focus({ preventScroll: true }),
    setPadRun,
    releasePadHolds,
    syncZoomButtons: ({ atMinZoom, atMaxZoom }) => {
      syncNavZoomButtons({
        navZoomIn,
        navZoomOut,
        fallbackTarget: navRunToggle,
        atMinZoom,
        atMaxZoom,
        doc,
      });
    },
  };
}
