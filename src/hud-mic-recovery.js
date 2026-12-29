import { mountTemplateRoot } from './hud-template-mount.js';

export const MIC_RECOVERY_HTML = `<div id="mic-recovery" class="mic-recovery plaque" role="region" aria-label="Microphone recovery" data-i18n-aria-label="voice.recoveryRegionAria" hidden>
  <div class="mic-recovery-copy">
    <p id="mic-recovery-title" class="mic-recovery-title"></p>
    <p id="mic-recovery-steps" class="mic-recovery-steps"></p>
  </div>
  <div class="mic-recovery-actions">
    <button id="mic-dismiss" type="button" class="button-quiet mic-dismiss" data-i18n="voice.dismiss">Dismiss</button>
    <button id="mic-retry" type="button" class="mic-retry" data-i18n="voice.retry">Retry microphone</button>
  </div>
</div>`;

export function mountMicRecovery(hudStack = null, doc = document) {
  return mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'mic-recovery',
    html: MIC_RECOVERY_HTML,
    anchorId: 'connection-banner',
    doc,
  });
}

export function createMicRecoveryController({
  hudStack,
  doc = document,
  getLocale,
  applyStaticLocale,
  guides,
  t,
  setMicStatusText,
  announcer,
  syncMicDescribedBy,
  onRestoreFocus,
  onRetry,
  onDismiss,
}) {
  const root = mountMicRecovery(hudStack, doc);
  if (root && getLocale() !== 'en') {
    applyStaticLocale(root);
  }
  const titleEl = doc.getElementById('mic-recovery-title');
  const stepsEl = doc.getElementById('mic-recovery-steps');
  const retryBtn = doc.getElementById('mic-retry');
  const dismissBtn = doc.getElementById('mic-dismiss');
  let source = null;

  retryBtn?.addEventListener('click', (event) => {
    onRetry(source, event);
  });
  dismissBtn?.addEventListener('click', (event) => {
    onDismiss(source, event);
  });

  function show(messageKey, message, nextSource, { announce = true } = {}) {
    if (!root) return;
    const steps = t(guides[messageKey]);
    setMicStatusText(null, '');
    if (titleEl) titleEl.textContent = message;
    if (stepsEl) stepsEl.textContent = steps;
    const hideRetry = messageKey === 'voice.unsupported';
    if (hideRetry && doc.activeElement === retryBtn) {
      dismissBtn?.focus({ preventScroll: true });
    }
    if (retryBtn) retryBtn.hidden = hideRetry;
    root.dataset.reason = messageKey.slice('voice.'.length);
    source = nextSource;
    root.hidden = false;
    if (announce) announcer.announceAssertive(`${message} ${steps}`, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
  }

  function hide() {
    if (!root) {
      source = null;
      return;
    }
    const active = doc.activeElement;
    if (!root.hidden && active && root.contains(active)) {
      onRestoreFocus(source);
    }
    source = null;
    if (!root.hidden) root.hidden = true;
  }

  return { root, show, hide };
}
