import {
  buildYouTubeEmbedUrl,
  computeMeetingWatchPositionSec,
  MEETING_WATCH_DRIFT_THRESHOLD_SEC,
  MEETING_WATCH_ORIGIN,
} from '../shared/meeting.js';

const YT_STATE_UNSTARTED = -1;
const YT_STATE_ENDED = 0;
const YT_STATE_PLAYING = 1;
const YT_STATE_PAUSED = 2;
const YT_STATE_BUFFERING = 3;
const YT_STATE_CUED = 5;

const AUTOPLAY_CHECK_DELAY_MS = 1_500;
const HANDSHAKE_RETRY_MS = 500;
const MAX_HANDSHAKE_ATTEMPTS = 12;

export function createMeetingWatchPlayer({
  iframeEl = null,
  win = typeof window !== 'undefined' ? window : null,
  origin = typeof window !== 'undefined' ? window.location?.origin : null,
  nowFn = () => Date.now(),
  onPlayerInfo = null,
  onAutoplayBlocked = null,
  driftThresholdSec = MEETING_WATCH_DRIFT_THRESHOLD_SEC,
} = {}) {
  let activeVideoId = null;
  let playerReady = false;
  let playerState = YT_STATE_UNSTARTED;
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

  function postMessageToPlayer(payload) {
    const targetWindow = iframeEl?.contentWindow;
    if (!targetWindow || typeof targetWindow.postMessage !== 'function') return false;
    try {
      targetWindow.postMessage(JSON.stringify(payload), MEETING_WATCH_ORIGIN);
      return true;
    } catch {
      return false;
    }
  }

  function sendCommand(func, args = []) {
    return postMessageToPlayer({
      event: 'command',
      func,
      args,
      id: playerId,
      channel: 'widget',
    });
  }

  function sendListeningHandshake() {
    postMessageToPlayer({
      event: 'listening',
      id: playerId,
      channel: 'widget',
    });
    sendCommand('addEventListener', ['onReady']);
    sendCommand('addEventListener', ['onStateChange']);
    sendCommand('addEventListener', ['onError']);
  }

  function startHandshakeLoop() {
    clearHandshakeTimer();
    handshakeAttempts = 0;
    sendListeningHandshake();
    handshakeTimer = setInterval(() => {
      if (playerReady || !activeVideoId || handshakeAttempts >= MAX_HANDSHAKE_ATTEMPTS) {
        clearHandshakeTimer();
        return;
      }
      handshakeAttempts += 1;
      sendListeningHandshake();
    }, HANDSHAKE_RETRY_MS);
  }

  function applyLocalAudioSettings() {
    if (!activeVideoId) return;
    sendCommand('setVolume', [Math.round(Math.max(0, Math.min(100, localVolume)))]);
    sendCommand(localMuted ? 'mute' : 'unMute');
  }

  function scheduleAutoplayCheck(watchState) {
    clearAutoplayCheckTimer();
    if (watchState?.status !== 'playing' || !activeVideoId) {
      setAutoplayBlocked(false);
      return;
    }
    autoplayCheckTimer = setTimeout(() => {
      autoplayCheckTimer = null;
      if (!activeVideoId || pendingSyncState?.status !== 'playing') return;
      if (
        playerState === YT_STATE_UNSTARTED ||
        playerState === YT_STATE_CUED ||
        playerState === YT_STATE_PAUSED
      ) {
        setAutoplayBlocked(true);
      }
    }, AUTOPLAY_CHECK_DELAY_MS);
  }

  function applyPlaybackSync(watchState, { forceSeek = false, nowMs = nowFn() } = {}) {
    if (!watchState?.videoId || watchState.status === 'idle') return;
    const targetSec = computeMeetingWatchPositionSec(watchState, nowMs);
    const driftSec = Math.abs(playerTimeSec - targetSec);
    const shouldSeek =
      forceSeek || (playerReady && driftSec > driftThresholdSec && nowMs - lastSeekAtMs > 1_200);

    if (shouldSeek) {
      sendCommand('seekTo', [targetSec, true]);
      playerTimeSec = targetSec;
      lastSeekAtMs = nowMs;
    }

    if (watchState.status === 'playing') {
      if (playerState !== YT_STATE_PLAYING && playerState !== YT_STATE_BUFFERING) {
        sendCommand('playVideo');
        scheduleAutoplayCheck(watchState);
      } else {
        setAutoplayBlocked(false);
      }
    } else if (watchState.status === 'paused') {
      clearAutoplayCheckTimer();
      setAutoplayBlocked(false);
      if (playerState === YT_STATE_PLAYING || playerState === YT_STATE_BUFFERING) {
        sendCommand('pauseVideo');
      }
    }
  }

  function syncToState(watchState, { nowMs = nowFn() } = {}) {
    pendingSyncState = watchState ?? null;
    if (!watchState || watchState.status === 'idle' || !watchState.videoId) {
      clearHandshakeTimer();
      clearAutoplayCheckTimer();
      setAutoplayBlocked(false);
      const hadVideo = activeVideoId !== null;
      activeVideoId = null;
      playerReady = false;
      playerState = YT_STATE_UNSTARTED;
      playerTimeSec = 0;
      playerDurationSec = 0;
      playerTitle = '';
      if (iframeEl) {
        iframeEl.hidden = true;
        if (hadVideo && iframeEl.src !== 'about:blank') {
          iframeEl.src = 'about:blank';
        }
      }
      return;
    }

    const isNewVideo = activeVideoId !== watchState.videoId;
    if (isNewVideo) {
      activeVideoId = watchState.videoId;
      playerReady = false;
      playerState = YT_STATE_UNSTARTED;
      playerTimeSec = computeMeetingWatchPositionSec(watchState, nowMs);
      playerDurationSec = Number.isFinite(watchState.durationSec) ? watchState.durationSec : 0;
      playerTitle = watchState.title || '';
      setAutoplayBlocked(false);

      if (iframeEl) {
        const embedUrl = buildYouTubeEmbedUrl(watchState.videoId, { origin });
        iframeEl.setAttribute?.('referrerpolicy', 'strict-origin-when-cross-origin');
        iframeEl.hidden = false;
        if (embedUrl && iframeEl.src !== embedUrl) {
          iframeEl.src = embedUrl;
        }
      }
      startHandshakeLoop();
      return;
    }

    if (watchState.title && !playerTitle) {
      playerTitle = watchState.title;
    }
    if (
      Number.isFinite(watchState.durationSec) &&
      watchState.durationSec > 0 &&
      !playerDurationSec
    ) {
      playerDurationSec = watchState.durationSec;
    }
    applyPlaybackSync(watchState, { forceSeek: false, nowMs });
  }

  function unmuteAndPlay(watchState = pendingSyncState) {
    localMuted = false;
    setAutoplayBlocked(false);
    clearAutoplayCheckTimer();
    if (!activeVideoId) return;
    applyLocalAudioSettings();
    const targetState = watchState ?? pendingSyncState;
    if (targetState?.videoId) {
      const liveSec = computeMeetingWatchPositionSec(targetState, nowFn());
      sendCommand('seekTo', [liveSec, true]);
      playerTimeSec = liveSec;
      lastSeekAtMs = nowFn();
      if (targetState.status === 'playing') {
        sendCommand('playVideo');
      }
    } else {
      sendCommand('playVideo');
    }
    onPlayerInfo?.(getSnapshot());
  }

  function setMuted(muted) {
    localMuted = Boolean(muted);
    if (activeVideoId) {
      sendCommand(localMuted ? 'mute' : 'unMute');
    }
    onPlayerInfo?.(getSnapshot());
  }

  function setVolume(volume) {
    const clamped = Math.round(Math.max(0, Math.min(100, Number(volume) || 0)));
    localVolume = clamped;
    if (clamped > 0 && localMuted) {
      localMuted = false;
    }
    if (activeVideoId) {
      sendCommand('setVolume', [localVolume]);
      sendCommand(localMuted ? 'mute' : 'unMute');
    }
    onPlayerInfo?.(getSnapshot());
  }

  function getSnapshot() {
    return {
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
    if (!event || event.origin !== MEETING_WATCH_ORIGIN) return;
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

    const eventName = payload.event;
    if (eventName === 'onReady') {
      playerReady = true;
      clearHandshakeTimer();
      applyLocalAudioSettings();
      if (pendingSyncState) {
        applyPlaybackSync(pendingSyncState, { forceSeek: true, nowMs: nowFn() });
      }
      onPlayerInfo?.(getSnapshot());
      return;
    }

    if (eventName === 'onStateChange' && typeof payload.info === 'number') {
      playerState = payload.info;
      if (playerState === YT_STATE_PLAYING) {
        clearAutoplayCheckTimer();
        setAutoplayBlocked(false);
      }
      onPlayerInfo?.(getSnapshot());
      return;
    }

    if (eventName === 'initialDelivery' || eventName === 'infoDelivery') {
      const info = payload.info;
      if (!info || typeof info !== 'object') return;
      if (!playerReady) {
        playerReady = true;
        clearHandshakeTimer();
        applyLocalAudioSettings();
        if (pendingSyncState) {
          applyPlaybackSync(pendingSyncState, { forceSeek: true, nowMs: nowFn() });
        }
      }
      if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
        playerTimeSec = Math.max(0, info.currentTime);
      }
      if (
        typeof info.duration === 'number' &&
        Number.isFinite(info.duration) &&
        info.duration > 0
      ) {
        playerDurationSec = info.duration;
      }
      if (typeof info.playerState === 'number') {
        playerState = info.playerState;
        if (playerState === YT_STATE_PLAYING) {
          clearAutoplayCheckTimer();
          setAutoplayBlocked(false);
        }
      }
      if (typeof info.videoData?.title === 'string' && info.videoData.title.trim()) {
        playerTitle = info.videoData.title.trim();
      }
      if (
        pendingSyncState &&
        pendingSyncState.status === 'playing' &&
        playerState === YT_STATE_PLAYING
      ) {
        const nowMs = nowFn();
        const targetSec = computeMeetingWatchPositionSec(pendingSyncState, nowMs);
        if (
          Math.abs(playerTimeSec - targetSec) > driftThresholdSec &&
          nowMs - lastSeekAtMs > 1_500
        ) {
          sendCommand('seekTo', [targetSec, true]);
          playerTimeSec = targetSec;
          lastSeekAtMs = nowMs;
        }
      }
      onPlayerInfo?.(getSnapshot());
    }
  }

  function handleIframeLoad() {
    if (!activeVideoId) return;
    startHandshakeLoop();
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

export const YT_PLAYER_STATES = Object.freeze({
  UNSTARTED: YT_STATE_UNSTARTED,
  ENDED: YT_STATE_ENDED,
  PLAYING: YT_STATE_PLAYING,
  PAUSED: YT_STATE_PAUSED,
  BUFFERING: YT_STATE_BUFFERING,
  CUED: YT_STATE_CUED,
});
