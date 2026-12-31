import { createConnectionBannerController, isAriaDisabled } from './connection-banner.js';
import { formatCooldownClock } from './cooldown-clock.js';
import { mountTemplateRoot } from './hud-template-mount.js';

export { createConnectionBannerController, isAriaDisabled } from './connection-banner.js';

export const BANNED_RETRY_COOLDOWN_MS = 10_000;

export const CONNECTION_BANNER_HTML = `<div id="connection-banner" class="connection-banner plaque" role="region" aria-label="Connection status" data-i18n-aria-label="connection.regionAria" hidden>
  <span id="connection-message" class="connection-message"></span>
  <div id="connection-actions" class="connection-actions">
    <button id="join-main-plaza" type="button" class="connection-retry" data-i18n="connection.joinMainPlaza" hidden>Join Main Plaza</button>
    <button id="retry-connect" type="button" class="connection-retry" data-i18n="connection.retryNow">Retry now</button>
    <button id="return-arrival" type="button" class="button-quiet connection-return" data-i18n="connection.returnArrival">Return to arrival</button>
  </div>
</div>`;

export function mountConnectionBanner(hudStack = null, doc = document) {
  return mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'connection-banner',
    html: CONNECTION_BANNER_HTML,
    doc,
  });
}

export function createHudConnectionBannerSession({
  hudStack,
  doc = document,
  t,
  getLocale,
  applyStaticLocale,
  focusFallback,
  announcer,
  canAct,
  onJoinMainPlaza,
  onRetryKicked,
  onRetryNow,
  onReturnArrival,
  schedule,
  unschedule,
  scheduleInterval,
  unscheduleInterval,
}) {
  const bannerEl = mountConnectionBanner(hudStack, doc);
  if (bannerEl && getLocale() !== 'en') {
    applyStaticLocale(bannerEl);
  }
  const messageEl = doc.getElementById('connection-message');
  const actionsEl = doc.getElementById('connection-actions');
  const joinMainPlazaButton = doc.getElementById('join-main-plaza');
  const retryConnectButton = doc.getElementById('retry-connect');
  const returnArrivalButton = doc.getElementById('return-arrival');

  const controller = createConnectionBannerController({
    bannerEl,
    messageEl,
    actionsEl,
    retryButtonEl: retryConnectButton,
    mainPlazaButtonEl: joinMainPlazaButton,
    doc,
    focusFallback,
    announcer,
    ...(schedule ? { schedule } : {}),
    ...(unschedule ? { unschedule } : {}),
    ...(scheduleInterval ? { scheduleInterval } : {}),
    ...(unscheduleInterval ? { unscheduleInterval } : {}),
  });

  function resolveMessage(payload) {
    if (!payload?.key) return '';
    return t(payload.key, payload.vars ?? null);
  }

  function show(
    state,
    { key = null, vars = null } = {},
    {
      showActions = state !== 'degraded',
      retryDisabled = false,
      autoDismissMs = 0,
      countdownSeconds = 0,
    } = {},
  ) {
    const normalizedSeconds =
      typeof countdownSeconds === 'number' && Number.isFinite(countdownSeconds)
        ? Math.max(0, Math.ceil(countdownSeconds))
        : 0;
    const payload = {
      state,
      key,
      vars: normalizedSeconds > 0 ? { ...(vars ?? {}), seconds: normalizedSeconds } : vars,
      retryLabelKey: 'connection.retryNow',
    };
    return controller.show(state, resolveMessage(payload), {
      showActions,
      showMainPlaza: false,
      retryDisabled,
      retryLabel: t('connection.retryNow'),
      autoDismissMs,
      payload,
      countdownSeconds: normalizedSeconds,
      formatCountdown:
        normalizedSeconds > 0
          ? (seconds) => {
              payload.vars = { ...(payload.vars ?? {}), seconds };
              return resolveMessage(payload);
            }
          : null,
    });
  }

  function showKicked(retryAfterMs = 0) {
    const normalizedMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
        ? Math.max(0, retryAfterMs)
        : 0;
    const countdownSeconds = normalizedMs > 0 ? Math.max(1, Math.ceil(normalizedMs / 1_000)) : 0;
    if (countdownSeconds > 0) {
      const payload = {
        state: 'kicked',
        key: 'connection.kickedCooldown',
        vars: { time: formatCooldownClock(countdownSeconds) },
        retryLabelKey: 'connection.rejoinIn',
      };
      controller.show('kicked', resolveMessage(payload), {
        showActions: true,
        showMainPlaza: true,
        retryDisabled: true,
        enableRetryOnCountdownEnd: true,
        payload,
        countdownSeconds,
        formatCountdown: (seconds) => {
          if (seconds <= 0) {
            payload.key = 'connection.kickedReady';
            payload.vars = null;
            return resolveMessage(payload);
          }
          payload.key = 'connection.kickedCooldown';
          payload.vars = { time: formatCooldownClock(seconds) };
          return resolveMessage(payload);
        },
        formatRetryLabel: (seconds) => {
          if (seconds <= 0) {
            payload.retryLabelKey = 'connection.rejoinRoom';
            return t('connection.rejoinRoom');
          }
          payload.retryLabelKey = 'connection.rejoinIn';
          return t('connection.rejoinIn', { time: formatCooldownClock(seconds) });
        },
        onCountdownEnd: () => {
          payload.key = 'connection.kickedReady';
          payload.vars = null;
          payload.retryLabelKey = 'connection.rejoinRoom';
          announcer.announcePolite(t('connection.kickedReady'));
        },
      });
      return;
    }
    const payload = {
      state: 'kicked',
      key: 'connection.kickedReady',
      vars: null,
      retryLabelKey: 'connection.rejoinRoom',
    };
    controller.show('kicked', resolveMessage(payload), {
      showActions: true,
      showMainPlaza: true,
      retryDisabled: false,
      retryLabel: t('connection.rejoinRoom'),
      payload,
    });
  }

  function showBanned(retryAfterMs = BANNED_RETRY_COOLDOWN_MS) {
    const normalizedMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
        ? Math.max(0, retryAfterMs)
        : BANNED_RETRY_COOLDOWN_MS;
    const countdownSeconds = normalizedMs > 0 ? Math.max(1, Math.ceil(normalizedMs / 1_000)) : 0;
    if (countdownSeconds > 0) {
      const payload = {
        state: 'kicked',
        key: 'connection.bannedByHost',
        vars: { time: formatCooldownClock(countdownSeconds) },
        retryLabelKey: 'connection.rejoinIn',
      };
      controller.show('kicked', resolveMessage(payload), {
        showActions: true,
        showMainPlaza: true,
        retryDisabled: true,
        enableRetryOnCountdownEnd: true,
        payload,
        countdownSeconds,
        formatCountdown: (seconds) => {
          payload.vars = seconds > 0 ? { time: formatCooldownClock(seconds) } : null;
          return resolveMessage(payload);
        },
        formatRetryLabel: (seconds) => {
          if (seconds <= 0) {
            payload.retryLabelKey = 'connection.tryRejoining';
            payload.vars = null;
            return t('connection.tryRejoining');
          }
          payload.retryLabelKey = 'connection.rejoinIn';
          payload.vars = { time: formatCooldownClock(seconds) };
          return t('connection.rejoinIn', { time: formatCooldownClock(seconds) });
        },
        onCountdownEnd: () => {
          payload.vars = null;
          payload.retryLabelKey = 'connection.tryRejoining';
          announcer?.announcePolite?.(t('connection.tryRejoining'));
        },
      });
      return;
    }
    const payload = {
      state: 'kicked',
      key: 'connection.bannedByHost',
      vars: null,
      retryLabelKey: 'connection.tryRejoining',
    };
    controller.show('kicked', resolveMessage(payload), {
      showActions: true,
      showMainPlaza: true,
      retryDisabled: false,
      retryLabel: t('connection.tryRejoining'),
      payload,
    });
  }

  function renderLocale() {
    const payload = controller.getPayload();
    if (!payload || controller.isHidden()) return;
    controller.updateMessage(resolveMessage(payload));
    const retryLabelKey = payload.retryLabelKey || 'connection.retryNow';
    controller.updateRetryLabel(t(retryLabelKey, payload.vars ?? null));
  }

  function hide() {
    controller.hide();
    controller.updateRetryLabel(t('connection.retryNow'));
  }

  joinMainPlazaButton?.addEventListener('click', () => {
    if (isAriaDisabled(joinMainPlazaButton) || !canAct()) return;
    controller.setMainPlazaDisabled(true);
    onJoinMainPlaza();
  });

  retryConnectButton?.addEventListener('click', () => {
    if (isAriaDisabled(retryConnectButton) || !canAct()) return;
    if (controller.getState() === 'kicked') {
      show(
        'reconnecting',
        { key: 'connection.connecting', vars: { attempt: 1, maxAttempts: 1 } },
        { showActions: true, retryDisabled: true },
      );
      onRetryKicked();
      return;
    }
    onRetryNow();
  });

  returnArrivalButton?.addEventListener('click', () => {
    onReturnArrival();
  });

  return {
    show,
    showKicked,
    showBanned,
    renderLocale,
    hide,
    hideIfState: controller.hideIfState,
    getState: controller.getState,
    getPayload: controller.getPayload,
    isHidden: controller.isHidden,
    destroy: controller.destroy,
  };
}
