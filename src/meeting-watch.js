import {
  buildMeetingWatchEmbedUrl,
  computeMeetingWatchPositionSec,
  getMeetingWatchProviderConfig,
  isValidYouTubeVideoId,
  MEETING_WATCH_DRIFT_THRESHOLD_SEC,
  MEETING_WATCH_IFRAME_SANDBOX,
  MEETING_WATCH_ORIGIN,
} from '../shared/meeting.js';

const PLAYER_STATE_UNSTARTED = -1;
const PLAYER_STATE_PLAYING = 1;
const PLAYER_STATE_PAUSED = 2;
const PLAYER_STATE_BUFFERING = 3;
const PLAYER_STATE_CUED = 5;

const AUTOPLAY_CHECK_DELAY_MS = 1_500;
const HANDSHAKE_RETRY_MS = 500;
const MAX_HANDSHAKE_ATTEMPTS = 12;

function createYouTubeAdapter({ postMessage, playerId }) {
  function sendCommand(func, args = []) {
    return postMessage(
      {
        event: 'command',
        func,
        args,
        id: playerId,
        channel: 'widget',
      },
      MEETING_WATCH_ORIGIN,
    );
  }

  return {
    provider: 'youtube',
    mode: 'video',
    embedOrigin: MEETING_WATCH_ORIGIN,
    supportsTransportSync: true,
    sendHandshake() {
      postMessage(
        {
          event: 'listening',
          id: playerId,
          channel: 'widget',
        },
        MEETING_WATCH_ORIGIN,
      );
      sendCommand('addEventListener', ['onReady']);
      sendCommand('addEventListener', ['onStateChange']);
      sendCommand('addEventListener', ['onError']);
    },
    play() {
      sendCommand('playVideo');
    },
    pause() {
      sendCommand('pauseVideo');
    },
    seekTo(targetSec) {
      sendCommand('seekTo', [targetSec, true]);
    },
    setVolume(volume) {
      sendCommand('setVolume', [Math.round(Math.max(0, Math.min(100, volume)))]);
    },
    setMuted(muted) {
      sendCommand(muted ? 'mute' : 'unMute');
    },
    parseMessage(payload) {
      const eventName = payload.event;
      if (eventName === 'onReady') {
        return { kind: 'ready' };
      }
      if (eventName === 'onStateChange' && typeof payload.info === 'number') {
        return { kind: 'state', playerState: payload.info };
      }
      if (eventName === 'initialDelivery' || eventName === 'infoDelivery') {
        const info = payload.info;
        if (!info || typeof info !== 'object') return null;
        return {
          kind: 'info',
          currentTime:
            typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)
              ? Math.max(0, info.currentTime)
              : null,
          duration:
            typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0
              ? info.duration
              : null,
          playerState: typeof info.playerState === 'number' ? info.playerState : null,
          title:
            typeof info.videoData?.title === 'string' && info.videoData.title.trim()
              ? info.videoData.title.trim()
              : null,
        };
      }
      return null;
    },
  };
}

function createVimeoAdapter({ postMessage }) {
  const VIMEO_ORIGIN = 'https://player.vimeo.com';

  function sendMethod(method, value) {
    const payload = value === undefined ? { method } : { method, value };
    return postMessage(payload, VIMEO_ORIGIN);
  }

  return {
    provider: 'vimeo',
    mode: 'video',
    embedOrigin: VIMEO_ORIGIN,
    supportsTransportSync: true,
    sendHandshake() {
      sendMethod('addEventListener', 'ready');
      sendMethod('addEventListener', 'play');
      sendMethod('addEventListener', 'pause');
      sendMethod('addEventListener', 'timeupdate');
      sendMethod('addEventListener', 'ended');
      sendMethod('getDuration');
      sendMethod('getVideoTitle');
    },
    play() {
      sendMethod('play');
    },
    pause() {
      sendMethod('pause');
    },
    seekTo(targetSec) {
      sendMethod('setCurrentTime', targetSec);
    },
    setVolume(volume) {
      const normalized = Math.max(0, Math.min(1, Number(volume) / 100));
      sendMethod('setVolume', Math.round(normalized * 100) / 100);
    },
    setMuted(muted) {
      sendMethod('setMuted', Boolean(muted));
    },
    parseMessage(payload) {
      if (payload.event === 'ready') {
        return { kind: 'ready' };
      }
      if (payload.event === 'play') {
        return { kind: 'state', playerState: PLAYER_STATE_PLAYING };
      }
      if (payload.event === 'pause' || payload.event === 'ended') {
        return { kind: 'state', playerState: PLAYER_STATE_PAUSED };
      }
      if (payload.event === 'timeupdate' && payload.data && typeof payload.data === 'object') {
        return {
          kind: 'info',
          currentTime:
            typeof payload.data.seconds === 'number' && Number.isFinite(payload.data.seconds)
              ? Math.max(0, payload.data.seconds)
              : null,
          duration:
            typeof payload.data.duration === 'number' &&
            Number.isFinite(payload.data.duration) &&
            payload.data.duration > 0
              ? payload.data.duration
              : null,
          playerState: null,
          title: null,
        };
      }
      if (
        payload.method === 'getDuration' &&
        typeof payload.value === 'number' &&
        Number.isFinite(payload.value) &&
        payload.value > 0
      ) {
        return {
          kind: 'info',
          currentTime: null,
          duration: payload.value,
          playerState: null,
          title: null,
        };
      }
      if (
        payload.method === 'getVideoTitle' &&
        typeof payload.value === 'string' &&
        payload.value.trim()
      ) {
        return {
          kind: 'info',
          currentTime: null,
          duration: null,
          playerState: null,
          title: payload.value.trim(),
        };
      }
      return null;
    },
  };
}

function createStaticEmbedAdapter(providerConfig) {
  return {
    provider: providerConfig.id,
    mode: providerConfig.mode,
    embedOrigin: providerConfig.embedOrigin,
    supportsTransportSync: false,
    sendHandshake() {},
    play() {},
    pause() {},
    seekTo() {},
    setVolume() {},
    setMuted() {},
    parseMessage() {
      return null;
    },
  };
}

function resolveWatchIdentity(watchState) {
  if (!watchState || watchState.status === 'idle') return null;
  const provider =
    getMeetingWatchProviderConfig(watchState.provider)?.id ??
    (isValidYouTubeVideoId(watchState.videoId) ? 'youtube' : null);
  const config = getMeetingWatchProviderConfig(provider);
  if (!config) return null;
  const resourceId =
    typeof watchState.resourceId === 'string' && watchState.resourceId
      ? watchState.resourceId
      : isValidYouTubeVideoId(watchState.videoId)
        ? watchState.videoId
        : null;
  if (!resourceId) return null;
  return {
    provider: config.id,
    mode: config.mode,
    resourceId,
    videoId: config.id === 'youtube' ? resourceId : null,
    key: `${config.id}:${resourceId}`,
    config,
  };
}

export function createMeetingWatchPlayer({
  iframeEl = null,
  win = typeof window !== 'undefined' ? window : null,
  origin = typeof window !== 'undefined' ? window.location?.origin : null,
  nowFn = () => Date.now(),
  onPlayerInfo = null,
  onAutoplayBlocked = null,
  driftThresholdSec = MEETING_WATCH_DRIFT_THRESHOLD_SEC,
} = {}) {
  let activeItemKey = null;
  let activeProvider = null;
  let activeMode = null;
  let activeResourceId = null;
  let activeVideoId = null;
  let activeAdapter = null;
  let playerReady = false;
  let playerState = PLAYER_STATE_UNSTARTED;
  let playerTimeSec = 0;
  let playerDurationSec = 0;
  let playerTitle = '';
  let localMuted = false;
  let localVolume = 75;
  let autoplayBlocked = false;
  let pendingSyncState = null;
  let lastSeekAtMs = 0;
  let handshakeTimer = null;
  let handshakeAttempts = 0;
  let autoplayCheckTimer = null;
  const playerId = 'coco-meeting-watch-player';

  function clearHandshakeTimer() {
    if (handshakeTimer !== null) {
      clearInterval(handshakeTimer);
      handshakeTimer = null;
    }
  }

  function clearAutoplayCheckTimer() {
    if (autoplayCheckTimer !== null) {
      clearTimeout(autoplayCheckTimer);
      autoplayCheckTimer = null;
    }
  }

  function setAutoplayBlocked(nextBlocked) {
    const normalized = Boolean(nextBlocked);
    if (autoplayBlocked === normalized) return;
    autoplayBlocked = normalized;
    onAutoplayBlocked?.(autoplayBlocked);
  }

  function postMessageToPlayer(payload, targetOrigin) {
    const targetWindow = iframeEl?.contentWindow;
    if (!targetWindow || typeof targetWindow.postMessage !== 'function' || !targetOrigin) {
      return false;
    }
    try {
      targetWindow.postMessage(JSON.stringify(payload), targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function createAdapterForConfig(config) {
    if (config.id === 'youtube') {
      return createYouTubeAdapter({ postMessage: postMessageToPlayer, playerId });
    }
    if (config.id === 'vimeo') {
      return createVimeoAdapter({ postMessage: postMessageToPlayer });
    }
    return createStaticEmbedAdapter(config);
  }

  function startHandshakeLoop() {
    clearHandshakeTimer();
    if (!activeAdapter?.supportsTransportSync || !activeItemKey) return;
    handshakeAttempts = 0;
    activeAdapter.sendHandshake();
    handshakeTimer = setInterval(() => {
      if (
        playerReady ||
        !activeItemKey ||
        !activeAdapter?.supportsTransportSync ||
        handshakeAttempts >= MAX_HANDSHAKE_ATTEMPTS
      ) {
        clearHandshakeTimer();
        return;
      }
      handshakeAttempts += 1;
      activeAdapter.sendHandshake();
    }, HANDSHAKE_RETRY_MS);
  }

  function applyLocalAudioSettings() {
    if (!activeItemKey || !activeAdapter?.supportsTransportSync) return;
    activeAdapter.setVolume(localVolume);
    activeAdapter.setMuted(localMuted);
  }

  function scheduleAutoplayCheck(watchState) {
    clearAutoplayCheckTimer();
    if (
      !activeAdapter?.supportsTransportSync ||
      watchState?.status !== 'playing' ||
      !activeItemKey
    ) {
      setAutoplayBlocked(false);
      return;
    }
    autoplayCheckTimer = setTimeout(() => {
      autoplayCheckTimer = null;
      if (
        !activeItemKey ||
        !activeAdapter?.supportsTransportSync ||
        pendingSyncState?.status !== 'playing'
      ) {
        return;
      }
      if (
        playerState === PLAYER_STATE_UNSTARTED ||
        playerState === PLAYER_STATE_CUED ||
        playerState === PLAYER_STATE_PAUSED
      ) {
        setAutoplayBlocked(true);
      }
    }, AUTOPLAY_CHECK_DELAY_MS);
  }

  function applyPlaybackSync(watchState, { forceSeek = false, nowMs = nowFn() } = {}) {
    if (
      !activeAdapter?.supportsTransportSync ||
      !watchState ||
      watchState.status === 'idle' ||
      watchState.mode === 'interactive'
    ) {
      return;
    }
    const targetSec = computeMeetingWatchPositionSec(watchState, nowMs);
    const driftSec = Math.abs(playerTimeSec - targetSec);
    const shouldSeek =
      forceSeek || (playerReady && driftSec > driftThresholdSec && nowMs - lastSeekAtMs > 1_200);

    if (shouldSeek) {
      activeAdapter.seekTo(targetSec);
      playerTimeSec = targetSec;
      lastSeekAtMs = nowMs;
    }

    if (watchState.status === 'playing') {
      if (playerState !== PLAYER_STATE_PLAYING && playerState !== PLAYER_STATE_BUFFERING) {
        activeAdapter.play();
        scheduleAutoplayCheck(watchState);
      } else {
        setAutoplayBlocked(false);
      }
    } else if (watchState.status === 'paused') {
      clearAutoplayCheckTimer();
      setAutoplayBlocked(false);
      if (playerState === PLAYER_STATE_PLAYING || playerState === PLAYER_STATE_BUFFERING) {
        activeAdapter.pause();
      }
    }
  }

  function syncToState(watchState, { nowMs = nowFn() } = {}) {
    pendingSyncState = watchState ?? null;
    const identity = resolveWatchIdentity(watchState);
    if (!identity) {
      clearHandshakeTimer();
      clearAutoplayCheckTimer();
      setAutoplayBlocked(false);
      const hadItem = activeItemKey !== null;
      activeItemKey = null;
      activeProvider = null;
      activeMode = null;
      activeResourceId = null;
      activeVideoId = null;
      activeAdapter = null;
      playerReady = false;
      playerState = PLAYER_STATE_UNSTARTED;
      playerTimeSec = 0;
      playerDurationSec = 0;
      playerTitle = '';
      if (iframeEl) {
        iframeEl.hidden = true;
        if (hadItem && iframeEl.src !== 'about:blank') {
          iframeEl.src = 'about:blank';
        }
      }
      return;
    }

    const isNewItem = activeItemKey !== identity.key;
    if (isNewItem) {
      clearHandshakeTimer();
      clearAutoplayCheckTimer();
      activeItemKey = identity.key;
      activeProvider = identity.provider;
      activeMode = identity.mode;
      activeResourceId = identity.resourceId;
      activeVideoId = identity.videoId;
      activeAdapter = createAdapterForConfig(identity.config);
      playerReady = !activeAdapter.supportsTransportSync;
      playerState = PLAYER_STATE_UNSTARTED;
      playerTimeSec =
        identity.mode === 'interactive' ? 0 : computeMeetingWatchPositionSec(watchState, nowMs);
      playerDurationSec =
        identity.mode === 'interactive'
          ? 0
          : Number.isFinite(watchState.durationSec)
            ? watchState.durationSec
            : 0;
      playerTitle = watchState.title || '';
      setAutoplayBlocked(false);

      if (iframeEl) {
        const embedUrl = buildMeetingWatchEmbedUrl(watchState, { origin });
        iframeEl.setAttribute?.('sandbox', MEETING_WATCH_IFRAME_SANDBOX);
        iframeEl.setAttribute?.('referrerpolicy', 'strict-origin-when-cross-origin');
        iframeEl.hidden = false;
        if (embedUrl && iframeEl.src !== embedUrl) {
          iframeEl.src = embedUrl;
        }
      }
      if (activeAdapter.supportsTransportSync) {
        startHandshakeLoop();
      }
      return;
    }

    if (watchState.title && !playerTitle) {
      playerTitle = watchState.title;
    }
    if (
      identity.mode === 'video' &&
      Number.isFinite(watchState.durationSec) &&
      watchState.durationSec > 0 &&
      !playerDurationSec
    ) {
      playerDurationSec = watchState.durationSec;
    }
    if (activeAdapter?.supportsTransportSync) {
      applyPlaybackSync(watchState, { forceSeek: false, nowMs });
    }
  }

  function unmuteAndPlay(watchState = pendingSyncState) {
    localMuted = false;
    setAutoplayBlocked(false);
    clearAutoplayCheckTimer();
    if (!activeItemKey || !activeAdapter?.supportsTransportSync) return;
    applyLocalAudioSettings();
    const targetState = watchState ?? pendingSyncState;
    if (resolveWatchIdentity(targetState)) {
      const liveSec = computeMeetingWatchPositionSec(targetState, nowFn());
      activeAdapter.seekTo(liveSec);
      playerTimeSec = liveSec;
      lastSeekAtMs = nowFn();
      if (targetState.status === 'playing') {
        activeAdapter.play();
      }
    } else {
      activeAdapter.play();
    }
    onPlayerInfo?.(getSnapshot());
  }

  function setMuted(muted) {
    localMuted = Boolean(muted);
    if (activeItemKey && activeAdapter?.supportsTransportSync) {
      activeAdapter.setMuted(localMuted);
    }
    onPlayerInfo?.(getSnapshot());
  }

  function setVolume(volume) {
    const clamped = Math.round(Math.max(0, Math.min(100, Number(volume) || 0)));
    localVolume = clamped;
    if (clamped > 0 && localMuted) {
      localMuted = false;
    }
    if (activeItemKey && activeAdapter?.supportsTransportSync) {
      activeAdapter.setVolume(localVolume);
      activeAdapter.setMuted(localMuted);
    }
    onPlayerInfo?.(getSnapshot());
  }

  function getSnapshot() {
    return {
      provider: activeProvider,
      mode: activeMode,
      resourceId: activeResourceId,
      videoId: activeVideoId,
      ready: playerReady,
      playerState,
      currentTimeSec: playerTimeSec,
      durationSec: playerDurationSec,
      title: playerTitle,
      muted: localMuted,
      volume: localVolume,
      autoplayBlocked,
    };
  }

  function handleWindowMessage(event) {
    if (!event || !activeAdapter?.supportsTransportSync) return;
    if (event.origin !== activeAdapter.embedOrigin) return;
    if (iframeEl?.contentWindow && event.source && event.source !== iframeEl.contentWindow) {
      return;
    }
    let payload = event.data;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        return;
      }
    }
    if (!payload || typeof payload !== 'object') return;

    const parsed = activeAdapter.parseMessage(payload);
    if (!parsed) return;

    if (parsed.kind === 'ready') {
      playerReady = true;
      clearHandshakeTimer();
      applyLocalAudioSettings();
      if (pendingSyncState) {
        applyPlaybackSync(pendingSyncState, { forceSeek: true, nowMs: nowFn() });
      }
      onPlayerInfo?.(getSnapshot());
      return;
    }

    if (parsed.kind === 'state') {
      playerState = parsed.playerState;
      if (playerState === PLAYER_STATE_PLAYING) {
        clearAutoplayCheckTimer();
        setAutoplayBlocked(false);
      }
      onPlayerInfo?.(getSnapshot());
      return;
    }

    if (parsed.kind === 'info') {
      if (!playerReady) {
        playerReady = true;
        clearHandshakeTimer();
        applyLocalAudioSettings();
        if (pendingSyncState) {
          applyPlaybackSync(pendingSyncState, { forceSeek: true, nowMs: nowFn() });
        }
      }
      if (parsed.currentTime !== null) {
        playerTimeSec = parsed.currentTime;
      }
      if (parsed.duration !== null) {
        playerDurationSec = parsed.duration;
      }
      if (parsed.playerState !== null) {
        playerState = parsed.playerState;
        if (playerState === PLAYER_STATE_PLAYING) {
          clearAutoplayCheckTimer();
          setAutoplayBlocked(false);
        }
      }
      if (parsed.title) {
        playerTitle = parsed.title;
      }
      if (
        pendingSyncState &&
        pendingSyncState.status === 'playing' &&
        (playerState === PLAYER_STATE_PLAYING || activeProvider === 'vimeo')
      ) {
        const nowMs = nowFn();
        const targetSec = computeMeetingWatchPositionSec(pendingSyncState, nowMs);
        if (
          Math.abs(playerTimeSec - targetSec) > driftThresholdSec &&
          nowMs - lastSeekAtMs > 1_500
        ) {
          activeAdapter.seekTo(targetSec);
          playerTimeSec = targetSec;
          lastSeekAtMs = nowMs;
        }
      }
      onPlayerInfo?.(getSnapshot());
    }
  }

  function handleIframeLoad() {
    if (!activeItemKey) return;
    if (activeAdapter?.supportsTransportSync) {
      startHandshakeLoop();
    } else if (!playerReady) {
      playerReady = true;
      onPlayerInfo?.(getSnapshot());
    }
  }

  win?.addEventListener?.('message', handleWindowMessage);
  iframeEl?.addEventListener?.('load', handleIframeLoad);

  function destroy() {
    clearHandshakeTimer();
    clearAutoplayCheckTimer();
    win?.removeEventListener?.('message', handleWindowMessage);
    iframeEl?.removeEventListener?.('load', handleIframeLoad);
  }

  return {
    syncToState,
    unmuteAndPlay,
    setMuted,
    setVolume,
    getSnapshot,
    destroy,
  };
}
