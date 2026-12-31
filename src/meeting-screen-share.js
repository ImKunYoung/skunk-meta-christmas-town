import {
  computeScreenShareViewerBitrate,
  DEFAULT_MEETING_ICE_SERVERS,
  MEETING_SCREEN_DEFAULT_FPS,
  MEETING_SCREEN_MAX_SHARERS,
  MEETING_SCREEN_MAX_VIEWERS,
  normalizeMeetingScreenShare,
  normalizeMeetingScreenShares,
  parseIceServersConfig,
} from '../shared/meeting.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_START_ACK_TIMEOUT_MS = 8_000;
const DEFAULT_DISCONNECT_GRACE_MS = 5_000;
const STATS_POLL_INTERVAL_MS = 2_000;

function streamHasActiveAudio(stream) {
  if (!stream) return false;
  const audioTracks =
    typeof stream.getAudioTracks === 'function'
      ? stream.getAudioTracks()
      : typeof stream.getTracks === 'function'
        ? stream.getTracks().filter((track) => track?.kind === 'audio')
        : [];
  return audioTracks.some((track) => track && track.readyState !== 'ended');
}

function streamHasTrack(stream, track) {
  if (!stream || !track) return false;
  const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
  return tracks.some((existing) => existing === track || (track.id && existing?.id === track.id));
}

function createFallbackMediaStream(initialTracks = []) {
  const tracks = initialTracks.filter(Boolean);
  return {
    addTrack(track) {
      if (!track || streamHasTrack(this, track)) return;
      tracks.push(track);
    },
    getTracks() {
      return [...tracks];
    },
    getVideoTracks() {
      return tracks.filter((track) => track?.kind === 'video');
    },
    getAudioTracks() {
      return tracks.filter((track) => track?.kind === 'audio');
    },
  };
}

export function isScreenShareSupported(
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  const hostname = win?.location?.hostname ?? '';
  const isLoopback = LOOPBACK_HOSTS.has(hostname);
  const isSecure = Boolean(win?.isSecureContext) || isLoopback;
  if (!isSecure) {
    return { supported: false, reason: 'insecure_origin' };
  }
  if (typeof nav?.mediaDevices?.getDisplayMedia !== 'function') {
    return { supported: false, reason: 'unsupported_browser' };
  }
  return { supported: true, reason: 'ok' };
}

export function createMeetingScreenShareController({
  getSelfId = () => null,
  getActiveZoneId = () => null,
  getIceServers = () => DEFAULT_MEETING_ICE_SERVERS,
  sendScreenAction = () => false,
  sendScreenSignal = () => false,
  onStateChange = null,
  mediaDevices = null,
  PeerConnection = null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  startAckTimeoutMs = DEFAULT_START_ACK_TIMEOUT_MS,
  disconnectGraceMs = DEFAULT_DISCONNECT_GRACE_MS,
} = {}) {
  // Active spot & multi-sharer roster
  let spotId = null;
  let shares = [];
  let selectedSessionId = null;
  let shareError = null;
  let statsTimer = null;

  // Independent local presenter session
  const presenter = {
    active: false,
    status: 'idle',
    spotId: null,
    sessionId: null,
    presenterId: null,
    presenterName: '',
    stream: null,
    fps: null,
    // Map<viewerId, { pc, sender, audioSender, pendingIce: Array }>
    peers: new Map(),
    startAckTimer: null,
    generation: 0,
  };

  // Independent remote viewer session (at most one remote RTCPeerConnection)
  const viewer = {
    status: 'idle',
    spotId: null,
    sessionId: null,
    presenterId: null,
    presenterName: '',
    stream: null,
    fps: null,
    errorReason: null,
    // { pc, pendingIce: Array } | null
    peer: null,
    connectTimer: null,
    disconnectTimer: null,
    generation: 0,
  };

  function resolvePeerConnectionCtor() {
    return (
      PeerConnection ??
      win?.RTCPeerConnection ??
      (typeof RTCPeerConnection !== 'undefined' ? RTCPeerConnection : null)
    );
  }

  function resolveMediaDevices() {
    return mediaDevices ?? nav?.mediaDevices ?? null;
  }

  function resolveIceServers() {
    const raw = getIceServers?.();
    return parseIceServersConfig(raw);
  }

  function clearPresenterStartAckTimer() {
    if (presenter.startAckTimer !== null) {
      clearTimeoutFn(presenter.startAckTimer);
      presenter.startAckTimer = null;
    }
  }

  function clearViewerConnectTimer() {
    if (viewer.connectTimer !== null) {
      clearTimeoutFn(viewer.connectTimer);
      viewer.connectTimer = null;
    }
  }

  function clearViewerDisconnectTimer() {
    if (viewer.disconnectTimer !== null) {
      clearTimeoutFn(viewer.disconnectTimer);
      viewer.disconnectTimer = null;
    }
  }

  function clearStatsTimer() {
    if (statsTimer !== null) {
      clearIntervalFn(statsTimer);
      statsTimer = null;
    }
  }

  function upsertShare(normalized) {
    if (!normalized) return;
    const existingIdx = shares.findIndex(
      (s) => s.sessionId === normalized.sessionId || s.presenterId === normalized.presenterId,
    );
    if (existingIdx !== -1) {
      shares[existingIdx] = normalized;
    } else if (shares.length < MEETING_SCREEN_MAX_SHARERS) {
      shares.push(normalized);
    }
  }

  function removeShareBySession(targetSessionId) {
    if (!targetSessionId) return false;
    const idx = shares.findIndex((s) => s.sessionId === targetSessionId);
    if (idx === -1) return false;
    shares.splice(idx, 1);
    return true;
  }

  function removeShareByPresenter(targetPresenterId) {
    if (!targetPresenterId) return null;
    const idx = shares.findIndex((s) => s.presenterId === targetPresenterId);
    if (idx === -1) return null;
    const [removed] = shares.splice(idx, 1);
    return removed;
  }

  function isViewingSelfPresenter() {
    if (!presenter.active) return false;
    if (
      viewer.status !== 'idle' &&
      selectedSessionId &&
      selectedSessionId !== presenter.sessionId
    ) {
      return false;
    }
    return true;
  }

  function getState() {
    const support = isScreenShareSupported(win, nav);
    const viewingSelf = isViewingSelfPresenter();
    const viewingRemote = !viewingSelf && viewer.status !== 'idle';

    let role = 'idle';
    let status = 'idle';
    let activeSessionId = null;
    let activePresenterId = null;
    let activePresenterName = '';
    let activeStream = null;
    let activeFps = null;
    let errorReason = null;

    if (viewingSelf) {
      role = 'presenter';
      status = presenter.status;
      activeSessionId = presenter.sessionId;
      activePresenterId = presenter.presenterId;
      activePresenterName = presenter.presenterName;
      activeStream = presenter.stream;
      activeFps = presenter.fps;
      errorReason = shareError;
    } else if (viewingRemote) {
      role = 'viewer';
      status = viewer.status;
      activeSessionId = viewer.sessionId;
      activePresenterId = viewer.presenterId;
      activePresenterName = viewer.presenterName;
      activeStream = viewer.stream;
      activeFps = viewer.fps;
      errorReason = viewer.errorReason ?? shareError;
    } else if (shareError) {
      status = 'failed';
      errorReason = shareError;
    }

    return {
      role,
      status,
      spotId: spotId ?? presenter.spotId ?? viewer.spotId,
      sessionId: activeSessionId,
      presenterId: activePresenterId,
      presenterName: activePresenterName,
      stream: activeStream,
      hasAudio: streamHasActiveAudio(activeStream),
      viewerCount: presenter.active ? presenter.peers.size : 0,
      fps: activeFps,
      errorReason,
      shareError,
      isSupported: support.supported,
      supportReason: support.reason,
      isPresenting: presenter.active,
      localSessionId: presenter.sessionId,
      localHasAudio: streamHasActiveAudio(presenter.stream),
      localViewerCount: presenter.peers.size,
      isViewingRemote: viewingRemote,
      shares: shares.map((s) => ({ ...s })),
      selectedSessionId: selectedSessionId ?? activeSessionId,
      maxSharers: MEETING_SCREEN_MAX_SHARERS,
    };
  }

  function emitState() {
    onStateChange?.(getState());
  }

  async function applySenderBitrate(sender, bitrateBps) {
    if (!sender || typeof sender.getParameters !== 'function') return;
    if (typeof sender.setParameters !== 'function') return;
    try {
      const params = sender.getParameters() ?? {};
      if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = bitrateBps;
      params.encodings[0].maxFramerate = MEETING_SCREEN_DEFAULT_FPS;
      await sender.setParameters(params);
    } catch {
      // Some browser/mock senders reject dynamic bitrate updates; ignore gracefully.
    }
  }

  function rebalancePresenterBitrates() {
    if (presenter.peers.size === 0) return;
    const perViewerBps = computeScreenShareViewerBitrate(presenter.peers.size);
    for (const entry of presenter.peers.values()) {
      void applySenderBitrate(entry.sender, perViewerBps);
    }
  }

  function closePresenterPeer(viewerId) {
    const entry = presenter.peers.get(viewerId);
    if (!entry) return false;
    presenter.peers.delete(viewerId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close?.();
    } catch {
      // Ignore close errors.
    }
    return true;
  }

  function closeAllPresenterPeers() {
    for (const viewerId of [...presenter.peers.keys()]) {
      closePresenterPeer(viewerId);
    }
  }

  function closeViewerPeer() {
    clearViewerDisconnectTimer();
    if (!viewer.peer) return;
    const { pc } = viewer.peer;
    viewer.peer = null;
    try {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.close?.();
    } catch {
      // Ignore close errors.
    }
  }

  function stopLocalTracks() {
    if (!presenter.stream) return;
    const tracks =
      typeof presenter.stream.getTracks === 'function' ? presenter.stream.getTracks() : [];
    for (const track of tracks) {
      try {
        track.onended = null;
        track.stop?.();
      } catch {
        // Ignore stop errors.
      }
    }
    presenter.stream = null;
  }

  function ensureStatsPolling() {
    const needsPolling = presenter.active || (viewer.status === 'live' && Boolean(viewer.peer?.pc));
    if (!needsPolling) {
      clearStatsTimer();
      return;
    }
    if (statsTimer !== null) return;
    statsTimer = setIntervalFn(async () => {
      let changed = false;
      if (presenter.active && presenter.stream) {
        const videoTrack = presenter.stream.getVideoTracks?.()[0];
        const settingsFps = videoTrack?.getSettings?.()?.frameRate;
        if (Number.isFinite(settingsFps) && settingsFps > 0) {
          const rounded = Math.round(settingsFps);
          if (rounded !== presenter.fps) {
            presenter.fps = rounded;
            changed = true;
          }
        }
      }
      if (
        viewer.status === 'live' &&
        viewer.peer?.pc &&
        typeof viewer.peer.pc.getStats === 'function'
      ) {
        try {
          const stats = await viewer.peer.pc.getStats();
          let detectedFps = null;
          stats?.forEach?.((report) => {
            if (
              report.type === 'inbound-rtp' &&
              (report.kind === 'video' || report.mediaType === 'video') &&
              Number.isFinite(report.framesPerSecond)
            ) {
              detectedFps = Math.round(report.framesPerSecond);
            }
          });
          if (detectedFps !== null && detectedFps !== viewer.fps) {
            viewer.fps = detectedFps;
            changed = true;
          }
        } catch {
          // Ignore transient stats errors.
        }
      }
      if (changed) emitState();
    }, STATS_POLL_INTERVAL_MS);
  }

  function teardownPresenter({ emitStop = false } = {}) {
    presenter.generation += 1;
    clearPresenterStartAckTimer();
    const prevSpotId = presenter.spotId;
    const prevSessionId = presenter.sessionId;
    const wasActive = presenter.active;
    closeAllPresenterPeers();
    stopLocalTracks();
    if (prevSessionId) {
      removeShareBySession(prevSessionId);
    }
    presenter.active = false;
    presenter.status = 'idle';
    presenter.spotId = null;
    presenter.sessionId = null;
    presenter.presenterId = null;
    presenter.presenterName = '';
    presenter.fps = null;
    ensureStatsPolling();
    if (emitStop && wasActive && prevSpotId) {
      sendScreenAction(prevSpotId, {
        action: 'stop',
        ...(prevSessionId ? { sessionId: prevSessionId } : {}),
      });
    }
    return prevSessionId;
  }

  function teardownViewer({ emitUnwatch = false } = {}) {
    viewer.generation += 1;
    const prevSpotId = viewer.spotId;
    const prevSessionId = viewer.sessionId;
    const wasActive = viewer.status !== 'idle';
    clearViewerConnectTimer();
    clearViewerDisconnectTimer();
    closeViewerPeer();
    viewer.status = 'idle';
    viewer.spotId = null;
    viewer.sessionId = null;
    viewer.presenterId = null;
    viewer.presenterName = '';
    viewer.stream = null;
    viewer.fps = null;
    viewer.errorReason = null;
    ensureStatsPolling();
    if (emitUnwatch && wasActive && prevSpotId && prevSessionId) {
      sendScreenAction(prevSpotId, {
        action: 'unwatch',
        sessionId: prevSessionId,
      });
    }
    return prevSessionId;
  }

  function teardownAll({ emitStop = false, emitUnwatch = false, keepError = null } = {}) {
    const prevSpotId = spotId ?? presenter.spotId ?? viewer.spotId;
    teardownPresenter({ emitStop });
    teardownViewer({ emitUnwatch });
    shares = [];
    selectedSessionId = null;
    shareError = keepError;
    spotId = keepError ? prevSpotId : null;
    clearStatsTimer();
    emitState();
  }

  function markViewerFailed(reason) {
    if (viewer.status === 'idle') return;
    clearViewerConnectTimer();
    clearViewerDisconnectTimer();
    closeViewerPeer();
    viewer.stream = null;
    viewer.status = 'failed';
    viewer.fps = null;
    viewer.errorReason = reason;
    ensureStatsPolling();
    emitState();
  }

  function armViewerConnectTimeout(expectedGen) {
    clearViewerConnectTimer();
    viewer.connectTimer = setTimeoutFn(() => {
      if (expectedGen !== viewer.generation) return;
      if (viewer.status === 'connecting') {
        markViewerFailed('connect_timeout');
      }
    }, connectTimeoutMs);
  }

  async function flushPendingIce(pc, pendingIce) {
    while (pendingIce.length > 0) {
      const candidate = pendingIce.shift();
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale or invalid ICE candidates.
      }
    }
  }

  async function createPresenterOfferForViewer(viewerId) {
    if (!presenter.active || !presenter.stream || !presenter.spotId || !presenter.sessionId) return;
    if (!viewerId || viewerId === getSelfId?.()) return;
    if (presenter.peers.has(viewerId)) {
      closePresenterPeer(viewerId);
    }
    if (presenter.peers.size >= MEETING_SCREEN_MAX_VIEWERS) return;
    const PC = resolvePeerConnectionCtor();
    if (!PC) return;

    const currentGen = presenter.generation;
    const currentSpotId = presenter.spotId;
    const currentSessionId = presenter.sessionId;
    const pc = new PC({ iceServers: resolveIceServers() });
    const videoTrack = presenter.stream.getVideoTracks?.()[0] ?? null;
    const audioTrack = presenter.stream.getAudioTracks?.()[0] ?? null;
    let sender = null;
    let audioSender = null;
    if (videoTrack && typeof pc.addTrack === 'function') {
      sender = pc.addTrack(videoTrack, presenter.stream);
    }
    if (audioTrack && typeof pc.addTrack === 'function') {
      audioSender = pc.addTrack(audioTrack, presenter.stream);
    }
    const entry = { pc, sender, audioSender, pendingIce: [] };
    presenter.peers.set(viewerId, entry);
    rebalancePresenterBitrates();
    emitState();

    pc.onicecandidate = (event) => {
      if (currentGen !== presenter.generation || !presenter.active) return;
      if (!event?.candidate) return;
      sendScreenSignal(currentSpotId, {
        targetId: viewerId,
        sessionId: currentSessionId,
        signalType: 'ice',
        candidate: {
          candidate: event.candidate.candidate ?? '',
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
        },
      });
    };

    const handleDisconnect = () => {
      if (currentGen !== presenter.generation) return;
      if (presenter.peers.get(viewerId)?.pc !== pc) return;
      const state = pc.connectionState ?? pc.iceConnectionState;
      if (state === 'failed' || state === 'closed') {
        if (closePresenterPeer(viewerId)) {
          rebalancePresenterBitrates();
          emitState();
        }
      }
    };
    pc.oniceconnectionstatechange = handleDisconnect;
    pc.onconnectionstatechange = handleDisconnect;

    try {
      const offer = await pc.createOffer();
      if (
        currentGen !== presenter.generation ||
        !presenter.active ||
        presenter.peers.get(viewerId)?.pc !== pc
      ) {
        return;
      }
      await pc.setLocalDescription(offer);
      if (
        currentGen !== presenter.generation ||
        !presenter.active ||
        presenter.peers.get(viewerId)?.pc !== pc
      ) {
        return;
      }
      sendScreenSignal(currentSpotId, {
        targetId: viewerId,
        sessionId: currentSessionId,
        signalType: 'offer',
        sdp: { type: 'offer', sdp: offer.sdp },
      });
    } catch {
      if (presenter.peers.get(viewerId)?.pc === pc && closePresenterPeer(viewerId)) {
        rebalancePresenterBitrates();
        emitState();
      }
    }
  }

  async function handleViewerOffer(packet) {
    if (
      viewer.status === 'idle' ||
      packet.spotId !== viewer.spotId ||
      packet.sessionId !== viewer.sessionId
    ) {
      return;
    }
    if (packet.fromId !== viewer.presenterId) return;
    const PC = resolvePeerConnectionCtor();
    if (!PC) {
      markViewerFailed('unsupported_browser');
      return;
    }

    const currentGen = viewer.generation;
    const currentSpotId = viewer.spotId;
    const currentSessionId = viewer.sessionId;
    const currentPresenterId = viewer.presenterId;

    closeViewerPeer();
    const pc = new PC({ iceServers: resolveIceServers() });
    viewer.peer = { pc, pendingIce: [] };

    pc.ontrack = (event) => {
      if (currentGen !== viewer.generation || viewer.status === 'idle') return;
      const eventStream = event?.streams?.[0] ?? null;
      const incomingTrack = event?.track ?? null;
      if (!eventStream && !incomingTrack) return;
      if (!viewer.stream) {
        if (eventStream) {
          viewer.stream = eventStream;
        } else if (typeof MediaStream !== 'undefined') {
          viewer.stream = new MediaStream([incomingTrack]);
        } else {
          viewer.stream = createFallbackMediaStream([incomingTrack]);
        }
      }
      if (
        incomingTrack &&
        typeof viewer.stream.addTrack === 'function' &&
        !streamHasTrack(viewer.stream, incomingTrack)
      ) {
        viewer.stream.addTrack(incomingTrack);
      }
      const videoTrack =
        incomingTrack?.kind === 'video'
          ? incomingTrack
          : !incomingTrack
            ? (eventStream?.getVideoTracks?.()[0] ?? null)
            : null;
      if (videoTrack) {
        videoTrack.onended = () => {
          if (
            currentGen !== viewer.generation ||
            viewer.status === 'idle' ||
            viewer.status === 'failed' ||
            viewer.peer?.pc !== pc
          ) {
            return;
          }
          markViewerFailed('ice_failed');
        };
      }
      if (incomingTrack?.kind === 'audio') {
        incomingTrack.onended = () => {
          if (currentGen !== viewer.generation || viewer.status === 'idle') return;
          emitState();
        };
      }
      clearViewerConnectTimer();
      clearViewerDisconnectTimer();
      viewer.status = 'live';
      viewer.errorReason = null;
      viewer.fps = MEETING_SCREEN_DEFAULT_FPS;
      ensureStatsPolling();
      emitState();
    };

    pc.onicecandidate = (event) => {
      if (currentGen !== viewer.generation || viewer.status === 'idle') return;
      if (!event?.candidate) return;
      sendScreenSignal(currentSpotId, {
        targetId: currentPresenterId,
        sessionId: currentSessionId,
        signalType: 'ice',
        candidate: {
          candidate: event.candidate.candidate ?? '',
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
        },
      });
    };

    const checkFailure = () => {
      if (currentGen !== viewer.generation || viewer.status === 'idle') return;
      if (viewer.peer?.pc !== pc) return;
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      if (iceState === 'failed' || connState === 'failed') {
        markViewerFailed('ice_failed');
        return;
      }
      if (iceState === 'disconnected' || connState === 'disconnected') {
        if (viewer.disconnectTimer === null) {
          viewer.disconnectTimer = setTimeoutFn(() => {
            viewer.disconnectTimer = null;
            if (currentGen !== viewer.generation || viewer.status === 'idle') return;
            if (viewer.peer?.pc !== pc) return;
            const latestIce = pc.iceConnectionState;
            const latestConn = pc.connectionState;
            if (
              latestIce === 'disconnected' ||
              latestConn === 'disconnected' ||
              latestIce === 'failed' ||
              latestConn === 'failed'
            ) {
              markViewerFailed('ice_failed');
            }
          }, disconnectGraceMs);
        }
      } else if (
        iceState === 'connected' ||
        iceState === 'completed' ||
        connState === 'connected'
      ) {
        clearViewerDisconnectTimer();
      }
    };
    pc.oniceconnectionstatechange = checkFailure;
    pc.onconnectionstatechange = checkFailure;

    try {
      await pc.setRemoteDescription(packet.sdp);
      if (currentGen !== viewer.generation || !viewer.peer || viewer.peer.pc !== pc) return;
      await flushPendingIce(pc, viewer.peer.pendingIce);
      const answer = await pc.createAnswer();
      if (currentGen !== viewer.generation || !viewer.peer || viewer.peer.pc !== pc) return;
      await pc.setLocalDescription(answer);
      if (currentGen !== viewer.generation || !viewer.peer || viewer.peer.pc !== pc) return;
      sendScreenSignal(currentSpotId, {
        targetId: currentPresenterId,
        sessionId: currentSessionId,
        signalType: 'answer',
        sdp: { type: 'answer', sdp: answer.sdp },
      });
    } catch {
      if (currentGen === viewer.generation) {
        markViewerFailed('ice_failed');
      }
    }
  }

  function beginViewerSession(targetSpotId, normalized, { sendWatch = false } = {}) {
    if (!targetSpotId || !normalized) return;
    if (
      viewer.status !== 'idle' &&
      viewer.spotId === targetSpotId &&
      viewer.sessionId === normalized.sessionId &&
      viewer.status !== 'failed' &&
      viewer.status !== 'viewer_limit'
    ) {
      selectedSessionId = normalized.sessionId;
      emitState();
      return;
    }
    const emitUnwatch = Boolean(
      viewer.status !== 'idle' &&
        viewer.spotId === targetSpotId &&
        viewer.sessionId &&
        viewer.sessionId !== normalized.sessionId,
    );
    teardownViewer({ emitUnwatch });
    spotId = targetSpotId;
    selectedSessionId = normalized.sessionId;
    viewer.status = 'connecting';
    viewer.spotId = targetSpotId;
    viewer.sessionId = normalized.sessionId;
    viewer.presenterId = normalized.presenterId;
    viewer.presenterName = normalized.presenterName;
    viewer.errorReason = null;
    shareError = null;
    armViewerConnectTimeout(viewer.generation);
    if (sendWatch) {
      sendScreenAction(targetSpotId, {
        action: 'watch',
        sessionId: normalized.sessionId,
      });
    }
    emitState();
  }

  function fallbackToNextShare(targetSpotId) {
    if (shares.length === 0) {
      selectedSessionId = null;
      if (!presenter.active && viewer.status === 'idle') {
        spotId = shareError ? targetSpotId : null;
      }
      emitState();
      return;
    }
    const next = shares[0];
    if (presenter.active && presenter.sessionId && next.sessionId === presenter.sessionId) {
      selectedSessionId = presenter.sessionId;
      emitState();
      return;
    }
    beginViewerSession(targetSpotId, next, { sendWatch: true });
  }

  async function startShare(targetSpotId = getActiveZoneId?.(), { audio = true } = {}) {
    if (!targetSpotId) return { ok: false, reason: 'no_spot' };
    const support = isScreenShareSupported(win, nav);
    if (!support.supported) {
      shareError = support.reason;
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: support.reason };
    }
    const devices = resolveMediaDevices();
    if (!devices || typeof devices.getDisplayMedia !== 'function') {
      shareError = 'unsupported_browser';
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: 'unsupported_browser' };
    }

    const selfId = getSelfId?.() ?? null;
    const otherShares =
      spotId === targetSpotId ? shares.filter((s) => !selfId || s.presenterId !== selfId) : [];
    if (!presenter.active && otherShares.length >= MEETING_SCREEN_MAX_SHARERS) {
      shareError = 'share_limit';
      emitState();
      return { ok: false, reason: 'share_limit' };
    }

    const wantAudio = Boolean(audio);
    const videoConstraints = {
      frameRate: { ideal: MEETING_SCREEN_DEFAULT_FPS, max: MEETING_SCREEN_DEFAULT_FPS },
    };
    let capturedStream;
    try {
      capturedStream = await devices.getDisplayMedia({
        video: videoConstraints,
        audio: wantAudio,
      });
    } catch (err) {
      const name = err?.name ?? '';
      if (name === 'AbortError' || name === 'NotAllowedError') {
        shareError = null;
        emitState();
        return { ok: false, reason: 'cancelled' };
      }
      if (wantAudio && (name === 'OverconstrainedError' || name === 'TypeError')) {
        try {
          capturedStream = await devices.getDisplayMedia({
            video: videoConstraints,
            audio: false,
          });
        } catch (fallbackErr) {
          const fallbackName = fallbackErr?.name ?? '';
          if (fallbackName === 'AbortError' || fallbackName === 'NotAllowedError') {
            shareError = null;
            emitState();
            return { ok: false, reason: 'cancelled' };
          }
          shareError = 'capture_failed';
          spotId = targetSpotId;
          emitState();
          return { ok: false, reason: 'capture_failed' };
        }
      } else {
        shareError = 'capture_failed';
        spotId = targetSpotId;
        emitState();
        return { ok: false, reason: 'capture_failed' };
      }
    }

    const videoTrack = capturedStream?.getVideoTracks?.()[0] ?? null;
    if (!videoTrack) {
      for (const track of capturedStream?.getTracks?.() ?? []) {
        track.stop?.();
      }
      shareError = 'capture_failed';
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: 'capture_failed' };
    }

    if (spotId && spotId !== targetSpotId) {
      teardownViewer({ emitUnwatch: true });
      shares = [];
    } else if (viewer.status !== 'idle') {
      // Unwatch remote stream while showing own preview; user can click another tab to watch concurrently
      teardownViewer({ emitUnwatch: true });
    }
    teardownPresenter({ emitStop: false });

    const currentGen = presenter.generation;
    spotId = targetSpotId;
    presenter.active = true;
    presenter.status = 'starting';
    presenter.spotId = targetSpotId;
    presenter.stream = capturedStream;
    presenter.presenterId = selfId;
    presenter.presenterName = '';
    selectedSessionId = null;
    shareError = null;
    const trackFps = videoTrack.getSettings?.()?.frameRate;
    presenter.fps =
      Number.isFinite(trackFps) && trackFps > 0 ? Math.round(trackFps) : MEETING_SCREEN_DEFAULT_FPS;

    videoTrack.onended = () => {
      if (currentGen !== presenter.generation || !presenter.active) return;
      stopShare({ emitStop: true });
    };
    const audioTrack = capturedStream?.getAudioTracks?.()[0] ?? null;
    if (audioTrack) {
      audioTrack.onended = () => {
        if (currentGen !== presenter.generation || !presenter.active) return;
        emitState();
      };
    }

    const sent = sendScreenAction(targetSpotId, { action: 'start' });
    if (!sent) {
      teardownPresenter({ emitStop: false });
      shareError = 'offline';
      emitState();
      return { ok: false, reason: 'offline' };
    }
    clearPresenterStartAckTimer();
    presenter.startAckTimer = setTimeoutFn(() => {
      presenter.startAckTimer = null;
      if (
        currentGen !== presenter.generation ||
        !presenter.active ||
        presenter.status !== 'starting'
      ) {
        return;
      }
      teardownPresenter({ emitStop: false });
      shareError = 'start_timeout';
      if (shares.length > 0 && !selectedSessionId) {
        selectedSessionId = shares[0].sessionId;
      }
      emitState();
    }, startAckTimeoutMs);
    ensureStatsPolling();
    emitState();
    return { ok: true };
  }

  function stopShare({ emitStop = true } = {}) {
    if (!presenter.active) return false;
    const prevSpotId = presenter.spotId ?? spotId;
    const prevSessionId = teardownPresenter({ emitStop });
    if (viewer.status !== 'idle' && viewer.sessionId) {
      selectedSessionId = viewer.sessionId;
      emitState();
      return true;
    }
    if (!selectedSessionId || selectedSessionId === prevSessionId) {
      fallbackToNextShare(prevSpotId);
    } else {
      emitState();
    }
    return true;
  }

  function selectShare(targetSessionId) {
    if (!targetSessionId || !spotId) return false;
    const target = shares.find((s) => s.sessionId === targetSessionId);
    if (!target) return false;
    shareError = null;

    // Selecting own active presenter session: tear down any remote viewer and show local preview
    if (presenter.active && presenter.sessionId && target.sessionId === presenter.sessionId) {
      teardownViewer({ emitUnwatch: true });
      selectedSessionId = presenter.sessionId;
      emitState();
      return true;
    }

    // Selecting a remote sharer's tab (works even while simultaneously presenting!)
    beginViewerSession(spotId, target, { sendWatch: true });
    return true;
  }

  function retryWatch(targetSessionId = selectedSessionId ?? viewer.sessionId) {
    const resolvedSessionId = targetSessionId ?? selectedSessionId ?? viewer.sessionId;
    const targetSpotId = spotId ?? viewer.spotId;
    if (!targetSpotId || !resolvedSessionId) return false;
    if (presenter.active && presenter.sessionId && resolvedSessionId === presenter.sessionId) {
      return false;
    }
    const targetShare =
      shares.find((s) => s.sessionId === resolvedSessionId) ??
      (viewer.sessionId === resolvedSessionId && viewer.presenterId
        ? {
            sessionId: viewer.sessionId,
            presenterId: viewer.presenterId,
            presenterName: viewer.presenterName,
            startedAt: 0,
          }
        : null);
    if (!targetShare) return false;
    beginViewerSession(targetSpotId, targetShare, { sendWatch: true });
    return true;
  }

  function forceStopRemote(targetSpotId = spotId, targetSessionId = selectedSessionId) {
    if (!targetSpotId) return false;
    return sendScreenAction(targetSpotId, {
      action: 'stop',
      ...(targetSessionId ? { sessionId: targetSessionId } : {}),
    });
  }

  function handleScreenPacket(packet) {
    if (!packet || typeof packet !== 'object') return false;
    const packetSpotId =
      typeof packet.spotId === 'string' && packet.spotId
        ? packet.spotId
        : packet.action === 'error' && presenter.active
          ? (presenter.spotId ?? '')
          : '';
    if (!packetSpotId) return false;
    const selfId = getSelfId?.() ?? null;

    if (packet.action === 'start') {
      const normalized = normalizeMeetingScreenShare(packet.screen);
      if (!normalized || Array.isArray(normalized)) return false;
      if (spotId && spotId !== packetSpotId) {
        teardownViewer({ emitUnwatch: false });
        shares = [];
        selectedSessionId = null;
      }
      spotId = packetSpotId;
      upsertShare(normalized);

      if (selfId && normalized.presenterId === selfId) {
        if (!presenter.active || presenter.spotId !== packetSpotId || !presenter.stream) {
          return false;
        }
        clearPresenterStartAckTimer();
        presenter.sessionId = normalized.sessionId;
        presenter.presenterId = normalized.presenterId;
        presenter.presenterName = normalized.presenterName;
        presenter.status = 'live';
        shareError = null;
        if (!selectedSessionId || viewer.status === 'idle') {
          selectedSessionId = normalized.sessionId;
        }
        emitState();
        const viewerIds = Array.isArray(packet.viewerIds) ? packet.viewerIds : [];
        for (const viewerId of viewerIds.slice(0, MEETING_SCREEN_MAX_VIEWERS)) {
          void createPresenterOfferForViewer(viewerId);
        }
        return true;
      }

      // Remote share started: if we are currently idle (not presenting and not watching anything),
      // auto-select and connect (server already auto-subscribed us).
      if (!presenter.active && viewer.status === 'idle') {
        beginViewerSession(packetSpotId, normalized, { sendWatch: false });
      } else {
        emitState();
      }
      return true;
    }

    if (packet.action === 'viewer_joined') {
      if (
        !presenter.active ||
        presenter.spotId !== packetSpotId ||
        presenter.sessionId !== packet.sessionId
      ) {
        return false;
      }
      if (typeof packet.viewerId === 'string' && packet.viewerId) {
        void createPresenterOfferForViewer(packet.viewerId);
        return true;
      }
      return false;
    }

    if (packet.action === 'viewer_left') {
      if (
        !presenter.active ||
        presenter.spotId !== packetSpotId ||
        presenter.sessionId !== packet.sessionId
      ) {
        return false;
      }
      if (typeof packet.viewerId === 'string' && closePresenterPeer(packet.viewerId)) {
        rebalancePresenterBitrates();
        emitState();
        return true;
      }
      return false;
    }

    if (packet.action === 'stop') {
      if (spotId && spotId !== packetSpotId) return false;
      const stoppedSessionId = typeof packet.sessionId === 'string' ? packet.sessionId : null;
      if (stoppedSessionId) {
        removeShareBySession(stoppedSessionId);
      } else if (typeof packet.presenterId === 'string') {
        removeShareByPresenter(packet.presenterId);
      } else {
        shares = [];
      }

      const stoppedPresenter =
        presenter.active &&
        presenter.spotId === packetSpotId &&
        (!stoppedSessionId || presenter.sessionId === stoppedSessionId);
      if (stoppedPresenter) {
        teardownPresenter({ emitStop: false });
      }

      const stoppedViewer =
        viewer.status !== 'idle' &&
        viewer.spotId === packetSpotId &&
        (!stoppedSessionId || viewer.sessionId === stoppedSessionId);
      if (stoppedViewer) {
        teardownViewer({ emitUnwatch: false });
      }

      const needsFallback =
        !selectedSessionId ||
        (stoppedSessionId && selectedSessionId === stoppedSessionId) ||
        !shares.some((s) => s.sessionId === selectedSessionId);
      if (needsFallback) {
        fallbackToNextShare(packetSpotId);
      } else {
        emitState();
      }
      return true;
    }

    if (packet.action === 'viewer_limit') {
      if (spotId && spotId !== packetSpotId) return false;
      const limitSessionId = typeof packet.sessionId === 'string' ? packet.sessionId : null;
      if (presenter.active && limitSessionId && presenter.sessionId === limitSessionId) {
        return false;
      }
      if (viewer.sessionId && limitSessionId && viewer.sessionId !== limitSessionId) {
        return false;
      }
      const matchingShare = limitSessionId
        ? (shares.find((s) => s.sessionId === limitSessionId) ?? null)
        : null;
      teardownViewer({ emitUnwatch: false });
      spotId = packetSpotId;
      viewer.status = 'viewer_limit';
      viewer.spotId = packetSpotId;
      viewer.sessionId = limitSessionId;
      viewer.presenterId = matchingShare?.presenterId ?? null;
      viewer.presenterName = matchingShare?.presenterName ?? '';
      viewer.errorReason = 'viewer_limit';
      if (limitSessionId) selectedSessionId = limitSessionId;
      emitState();
      return true;
    }

    if (packet.action === 'error') {
      if (presenter.active && presenter.spotId === packetSpotId) {
        const reason = typeof packet.reason === 'string' ? packet.reason : 'share_limit';
        teardownPresenter({ emitStop: false });
        shareError = reason;
        if (shares.length > 0 && !selectedSessionId) {
          selectedSessionId = shares[0].sessionId;
        }
        emitState();
        return true;
      }
      return false;
    }

    return false;
  }

  function handleSignalPacket(packet) {
    if (!packet || typeof packet !== 'object') return false;
    const fromId = typeof packet.fromId === 'string' ? packet.fromId : '';
    if (!fromId) return false;

    // Route to local presenter session if spotId + sessionId match
    if (
      presenter.active &&
      packet.spotId === presenter.spotId &&
      packet.sessionId === presenter.sessionId
    ) {
      const entry = presenter.peers.get(fromId);
      if (!entry) return false;
      if (packet.signalType === 'answer' && packet.sdp) {
        void (async () => {
          try {
            await entry.pc.setRemoteDescription(packet.sdp);
            await flushPendingIce(entry.pc, entry.pendingIce);
          } catch {
            if (closePresenterPeer(fromId)) {
              rebalancePresenterBitrates();
              emitState();
            }
          }
        })();
        return true;
      }
      if (packet.signalType === 'ice') {
        const candidate = packet.candidate ?? null;
        if (entry.pc.remoteDescription) {
          void Promise.resolve(entry.pc.addIceCandidate(candidate)).catch(() => {});
        } else {
          entry.pendingIce.push(candidate);
        }
        return true;
      }
      return false;
    }

    // Route to remote viewer session if spotId + sessionId match
    if (
      viewer.status !== 'idle' &&
      packet.spotId === viewer.spotId &&
      packet.sessionId === viewer.sessionId
    ) {
      if (fromId !== viewer.presenterId) return false;
      if (packet.signalType === 'offer' && packet.sdp) {
        void handleViewerOffer(packet);
        return true;
      }
      if (packet.signalType === 'ice' && viewer.peer) {
        const candidate = packet.candidate ?? null;
        if (viewer.peer.pc.remoteDescription) {
          void Promise.resolve(viewer.peer.pc.addIceCandidate(candidate)).catch(() => {});
        } else {
          viewer.peer.pendingIce.push(candidate);
        }
        return true;
      }
    }

    return false;
  }

  function hydrateFromWelcome(targetSpotId, rawScreens) {
    const normalizedList = normalizeMeetingScreenShares(rawScreens);
    if (normalizedList.length === 0) return false;
    const selfId = getSelfId?.() ?? null;
    const remoteShares = normalizedList.filter((s) => !selfId || s.presenterId !== selfId);
    if (remoteShares.length === 0) return false;
    spotId = targetSpotId;
    shares = [...remoteShares];
    beginViewerSession(targetSpotId, remoteShares[0], { sendWatch: false });
    return true;
  }

  function handleZoneExit(prevSpotId) {
    if (!prevSpotId) return;
    const matchesAny =
      spotId === prevSpotId || presenter.spotId === prevSpotId || viewer.spotId === prevSpotId;
    if (!matchesAny) return;
    teardownAll({
      emitStop: presenter.active && presenter.spotId === prevSpotId,
      emitUnwatch: false,
    });
  }

  function handlePeerBlocked(peerId) {
    if (typeof peerId !== 'string' || !peerId) return false;
    let changed = false;
    if (presenter.active && closePresenterPeer(peerId)) {
      rebalancePresenterBitrates();
      changed = true;
    }
    const removedShare = removeShareByPresenter(peerId);
    if (removedShare) {
      changed = true;
    }
    if (viewer.status !== 'idle' && viewer.presenterId === peerId) {
      const currentSpot = viewer.spotId ?? spotId;
      teardownViewer({ emitUnwatch: false });
      changed = true;
      if (selectedSessionId === removedShare?.sessionId || !selectedSessionId) {
        fallbackToNextShare(currentSpot);
        return true;
      }
    }
    if (changed) emitState();
    return changed;
  }

  function reset() {
    teardownAll({ emitStop: false, emitUnwatch: false });
  }

  return {
    getState,
    startShare,
    stopShare,
    selectShare,
    retryWatch,
    forceStopRemote,
    handleScreenPacket,
    handleSignalPacket,
    hydrateFromWelcome,
    handleZoneExit,
    handlePeerBlocked,
    reset,
  };
}
