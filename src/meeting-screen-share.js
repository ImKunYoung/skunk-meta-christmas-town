import {
  computeScreenShareViewerBitrate,
  DEFAULT_MEETING_ICE_SERVERS,
  MEETING_SCREEN_DEFAULT_FPS,
  MEETING_SCREEN_MAX_VIEWERS,
  normalizeMeetingScreenShare,
  parseIceServersConfig,
} from '../shared/meeting.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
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
} = {}) {
  let role = 'idle';
  let status = 'idle';
  let spotId = null;
  let sessionId = null;
  let presenterId = null;
  let presenterName = '';
  let localStream = null;
  let remoteStream = null;
  let fps = null;
  let errorReason = null;
  let connectTimer = null;
  let statsTimer = null;
  let generation = 0;

  // Presenter: Map<viewerId, { pc, sender, pendingIce: Array }>
  const presenterPeers = new Map();
  // Viewer: { pc, pendingIce: Array } | null
  let viewerPeer = null;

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

  function clearConnectTimer() {
    if (connectTimer !== null) {
      clearTimeoutFn(connectTimer);
      connectTimer = null;
    }
  }

  function clearStatsTimer() {
    if (statsTimer !== null) {
      clearIntervalFn(statsTimer);
      statsTimer = null;
    }
  }

  function getState() {
    const support = isScreenShareSupported(win, nav);
    const activeStream = role === 'presenter' ? localStream : remoteStream;
    return {
      role,
      status,
      spotId,
      sessionId,
      presenterId,
      presenterName,
      stream: activeStream,
      hasAudio: streamHasActiveAudio(activeStream),
      viewerCount: role === 'presenter' ? presenterPeers.size : 0,
      fps,
      errorReason,
      isSupported: support.supported,
      supportReason: support.reason,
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
    if (presenterPeers.size === 0) return;
    const perViewerBps = computeScreenShareViewerBitrate(presenterPeers.size);
    for (const entry of presenterPeers.values()) {
      void applySenderBitrate(entry.sender, perViewerBps);
    }
  }

  function closePresenterPeer(viewerId) {
    const entry = presenterPeers.get(viewerId);
    if (!entry) return false;
    presenterPeers.delete(viewerId);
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
    for (const viewerId of [...presenterPeers.keys()]) {
      closePresenterPeer(viewerId);
    }
  }

  function closeViewerPeer() {
    if (!viewerPeer) return;
    const { pc } = viewerPeer;
    viewerPeer = null;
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
    if (!localStream) return;
    const tracks = typeof localStream.getTracks === 'function' ? localStream.getTracks() : [];
    for (const track of tracks) {
      try {
        track.onended = null;
        track.stop?.();
      } catch {
        // Ignore stop errors.
      }
    }
    localStream = null;
  }

  function startStatsPolling() {
    clearStatsTimer();
    statsTimer = setIntervalFn(async () => {
      if (role === 'presenter' && localStream) {
        const videoTrack = localStream.getVideoTracks?.()[0];
        const settingsFps = videoTrack?.getSettings?.()?.frameRate;
        if (Number.isFinite(settingsFps) && settingsFps > 0) {
          const rounded = Math.round(settingsFps);
          if (rounded !== fps) {
            fps = rounded;
            emitState();
          }
        }
        return;
      }
      if (role === 'viewer' && viewerPeer?.pc && typeof viewerPeer.pc.getStats === 'function') {
        try {
          const stats = await viewerPeer.pc.getStats();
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
          if (detectedFps !== null && detectedFps !== fps) {
            fps = detectedFps;
            emitState();
          }
        } catch {
          // Ignore transient stats errors.
        }
      }
    }, STATS_POLL_INTERVAL_MS);
  }

  function teardown({ emitStop = false, keepError = null } = {}) {
    generation += 1;
    const prevSpotId = spotId;
    const prevSessionId = sessionId;
    const wasPresenter = role === 'presenter';
    clearConnectTimer();
    clearStatsTimer();
    closeAllPresenterPeers();
    closeViewerPeer();
    stopLocalTracks();
    remoteStream = null;
    role = 'idle';
    status = keepError ? 'failed' : 'idle';
    spotId = keepError ? prevSpotId : null;
    sessionId = null;
    presenterId = null;
    presenterName = '';
    fps = null;
    errorReason = keepError;
    if (emitStop && wasPresenter && prevSpotId) {
      sendScreenAction(prevSpotId, {
        action: 'stop',
        ...(prevSessionId ? { sessionId: prevSessionId } : {}),
      });
    }
    emitState();
  }

  function markViewerFailed(reason) {
    if (role !== 'viewer') return;
    clearConnectTimer();
    clearStatsTimer();
    closeViewerPeer();
    remoteStream = null;
    status = 'failed';
    fps = null;
    errorReason = reason;
    emitState();
  }

  function armViewerConnectTimeout(expectedGen) {
    clearConnectTimer();
    connectTimer = setTimeoutFn(() => {
      if (expectedGen !== generation) return;
      if (role === 'viewer' && status === 'connecting') {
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
    if (role !== 'presenter' || !localStream || !spotId || !sessionId) return;
    if (!viewerId || viewerId === getSelfId?.()) return;
    if (presenterPeers.has(viewerId)) return;
    if (presenterPeers.size >= MEETING_SCREEN_MAX_VIEWERS) return;
    const PC = resolvePeerConnectionCtor();
    if (!PC) return;

    const currentGen = generation;
    const currentSpotId = spotId;
    const currentSessionId = sessionId;
    const pc = new PC({ iceServers: resolveIceServers() });
    const videoTrack = localStream.getVideoTracks?.()[0] ?? null;
    const audioTrack = localStream.getAudioTracks?.()[0] ?? null;
    let sender = null;
    let audioSender = null;
    if (videoTrack && typeof pc.addTrack === 'function') {
      sender = pc.addTrack(videoTrack, localStream);
    }
    if (audioTrack && typeof pc.addTrack === 'function') {
      audioSender = pc.addTrack(audioTrack, localStream);
    }
    const entry = { pc, sender, audioSender, pendingIce: [] };
    presenterPeers.set(viewerId, entry);
    rebalancePresenterBitrates();
    emitState();

    pc.onicecandidate = (event) => {
      if (currentGen !== generation || role !== 'presenter') return;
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
      if (currentGen !== generation) return;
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
      if (currentGen !== generation || role !== 'presenter') return;
      await pc.setLocalDescription(offer);
      if (currentGen !== generation || role !== 'presenter') return;
      sendScreenSignal(currentSpotId, {
        targetId: viewerId,
        sessionId: currentSessionId,
        signalType: 'offer',
        sdp: { type: 'offer', sdp: offer.sdp },
      });
    } catch {
      if (closePresenterPeer(viewerId)) {
        rebalancePresenterBitrates();
        emitState();
      }
    }
  }

  async function handleViewerOffer(packet) {
    if (role !== 'viewer' || packet.spotId !== spotId || packet.sessionId !== sessionId) return;
    if (packet.fromId !== presenterId) return;
    const PC = resolvePeerConnectionCtor();
    if (!PC) {
      markViewerFailed('unsupported_browser');
      return;
    }

    const currentGen = generation;
    const currentSpotId = spotId;
    const currentSessionId = sessionId;
    const currentPresenterId = presenterId;

    closeViewerPeer();
    const pc = new PC({ iceServers: resolveIceServers() });
    viewerPeer = { pc, pendingIce: [] };

    pc.ontrack = (event) => {
      if (currentGen !== generation || role !== 'viewer') return;
      const eventStream = event?.streams?.[0] ?? null;
      const incomingTrack = event?.track ?? null;
      if (!eventStream && !incomingTrack) return;
      if (!remoteStream) {
        if (eventStream) {
          remoteStream = eventStream;
        } else if (typeof MediaStream !== 'undefined') {
          remoteStream = new MediaStream([incomingTrack]);
        } else {
          remoteStream = createFallbackMediaStream([incomingTrack]);
        }
      }
      if (
        incomingTrack &&
        typeof remoteStream.addTrack === 'function' &&
        !streamHasTrack(remoteStream, incomingTrack)
      ) {
        remoteStream.addTrack(incomingTrack);
      }
      if (incomingTrack?.kind === 'audio') {
        incomingTrack.onended = () => {
          if (currentGen !== generation || role !== 'viewer') return;
          emitState();
        };
      }
      clearConnectTimer();
      status = 'live';
      errorReason = null;
      fps = MEETING_SCREEN_DEFAULT_FPS;
      startStatsPolling();
      emitState();
    };

    pc.onicecandidate = (event) => {
      if (currentGen !== generation || role !== 'viewer') return;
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
      if (currentGen !== generation || role !== 'viewer') return;
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      if (iceState === 'failed' || connState === 'failed') {
        markViewerFailed('ice_failed');
      }
    };
    pc.oniceconnectionstatechange = checkFailure;
    pc.onconnectionstatechange = checkFailure;

    try {
      await pc.setRemoteDescription(packet.sdp);
      if (currentGen !== generation || !viewerPeer || viewerPeer.pc !== pc) return;
      await flushPendingIce(pc, viewerPeer.pendingIce);
      const answer = await pc.createAnswer();
      if (currentGen !== generation || !viewerPeer || viewerPeer.pc !== pc) return;
      await pc.setLocalDescription(answer);
      if (currentGen !== generation || !viewerPeer || viewerPeer.pc !== pc) return;
      sendScreenSignal(currentSpotId, {
        targetId: currentPresenterId,
        sessionId: currentSessionId,
        signalType: 'answer',
        sdp: { type: 'answer', sdp: answer.sdp },
      });
    } catch {
      if (currentGen === generation) {
        markViewerFailed('ice_failed');
      }
    }
  }

  async function startShare(targetSpotId = getActiveZoneId?.(), { audio = true } = {}) {
    if (!targetSpotId) return { ok: false, reason: 'no_spot' };
    const support = isScreenShareSupported(win, nav);
    if (!support.supported) {
      errorReason = support.reason;
      status = 'failed';
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: support.reason };
    }
    const devices = resolveMediaDevices();
    if (!devices || typeof devices.getDisplayMedia !== 'function') {
      errorReason = 'unsupported_browser';
      status = 'failed';
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: 'unsupported_browser' };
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
        errorReason = null;
        if (role === 'idle') status = 'idle';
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
            errorReason = null;
            if (role === 'idle') status = 'idle';
            emitState();
            return { ok: false, reason: 'cancelled' };
          }
          errorReason = 'capture_failed';
          status = 'failed';
          spotId = targetSpotId;
          emitState();
          return { ok: false, reason: 'capture_failed' };
        }
      } else {
        errorReason = 'capture_failed';
        status = 'failed';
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
      errorReason = 'capture_failed';
      status = 'failed';
      spotId = targetSpotId;
      emitState();
      return { ok: false, reason: 'capture_failed' };
    }

    teardown({ emitStop: false });
    const currentGen = generation;
    localStream = capturedStream;
    role = 'presenter';
    status = 'starting';
    spotId = targetSpotId;
    presenterId = getSelfId?.() ?? null;
    presenterName = '';
    errorReason = null;
    const trackFps = videoTrack.getSettings?.()?.frameRate;
    fps =
      Number.isFinite(trackFps) && trackFps > 0 ? Math.round(trackFps) : MEETING_SCREEN_DEFAULT_FPS;

    videoTrack.onended = () => {
      if (currentGen !== generation || role !== 'presenter') return;
      teardown({ emitStop: true });
    };
    const audioTrack = capturedStream?.getAudioTracks?.()[0] ?? null;
    if (audioTrack) {
      audioTrack.onended = () => {
        if (currentGen !== generation || role !== 'presenter') return;
        emitState();
      };
    }

    const sent = sendScreenAction(targetSpotId, { action: 'start' });
    if (!sent) {
      teardown({ emitStop: false, keepError: 'offline' });
      return { ok: false, reason: 'offline' };
    }
    startStatsPolling();
    emitState();
    return { ok: true };
  }

  function stopShare({ emitStop = true } = {}) {
    if (role === 'presenter') {
      teardown({ emitStop });
      return true;
    }
    return false;
  }

  function forceStopRemote(targetSpotId = spotId) {
    if (!targetSpotId) return false;
    return sendScreenAction(targetSpotId, { action: 'stop' });
  }

  function beginViewerSession(targetSpotId, normalized) {
    if (!targetSpotId || !normalized) return;
    if (
      role === 'viewer' &&
      spotId === targetSpotId &&
      sessionId === normalized.sessionId &&
      status !== 'failed'
    ) {
      return;
    }
    teardown({ emitStop: false });
    role = 'viewer';
    status = 'connecting';
    spotId = targetSpotId;
    sessionId = normalized.sessionId;
    presenterId = normalized.presenterId;
    presenterName = normalized.presenterName;
    errorReason = null;
    armViewerConnectTimeout(generation);
    emitState();
  }

  function handleScreenPacket(packet) {
    if (!packet || typeof packet !== 'object') return false;
    const packetSpotId = typeof packet.spotId === 'string' ? packet.spotId : '';
    if (!packetSpotId) return false;
    const selfId = getSelfId?.() ?? null;

    if (packet.action === 'start') {
      const normalized = normalizeMeetingScreenShare(packet.screen);
      if (!normalized) return false;
      if (selfId && normalized.presenterId === selfId) {
        if (role !== 'presenter' || spotId !== packetSpotId || !localStream) {
          return false;
        }
        sessionId = normalized.sessionId;
        presenterId = normalized.presenterId;
        presenterName = normalized.presenterName;
        status = 'live';
        errorReason = null;
        emitState();
        const viewerIds = Array.isArray(packet.viewerIds) ? packet.viewerIds : [];
        for (const viewerId of viewerIds.slice(0, MEETING_SCREEN_MAX_VIEWERS)) {
          void createPresenterOfferForViewer(viewerId);
        }
        return true;
      }
      beginViewerSession(packetSpotId, normalized);
      return true;
    }

    if (packet.action === 'viewer_joined') {
      if (role !== 'presenter' || spotId !== packetSpotId || sessionId !== packet.sessionId) {
        return false;
      }
      if (typeof packet.viewerId === 'string' && packet.viewerId) {
        void createPresenterOfferForViewer(packet.viewerId);
        return true;
      }
      return false;
    }

    if (packet.action === 'viewer_left') {
      if (role !== 'presenter' || spotId !== packetSpotId || sessionId !== packet.sessionId) {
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
      if (spotId !== packetSpotId) return false;
      if (packet.sessionId && sessionId && packet.sessionId !== sessionId) return false;
      teardown({ emitStop: false });
      return true;
    }

    if (packet.action === 'viewer_limit') {
      if (role === 'presenter' && spotId === packetSpotId) return false;
      teardown({ emitStop: false });
      role = 'viewer';
      status = 'viewer_limit';
      spotId = packetSpotId;
      sessionId = typeof packet.sessionId === 'string' ? packet.sessionId : null;
      errorReason = 'viewer_limit';
      emitState();
      return true;
    }

    if (packet.action === 'error') {
      if (role === 'presenter' && spotId === packetSpotId) {
        teardown({
          emitStop: false,
          keepError: typeof packet.reason === 'string' ? packet.reason : 'presenter_locked',
        });
        return true;
      }
      return false;
    }

    return false;
  }

  function handleSignalPacket(packet) {
    if (!packet || typeof packet !== 'object') return false;
    if (packet.spotId !== spotId || packet.sessionId !== sessionId) return false;
    const fromId = typeof packet.fromId === 'string' ? packet.fromId : '';
    if (!fromId) return false;

    if (role === 'presenter') {
      const entry = presenterPeers.get(fromId);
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

    if (role === 'viewer') {
      if (fromId !== presenterId) return false;
      if (packet.signalType === 'offer' && packet.sdp) {
        void handleViewerOffer(packet);
        return true;
      }
      if (packet.signalType === 'ice' && viewerPeer) {
        const candidate = packet.candidate ?? null;
        if (viewerPeer.pc.remoteDescription) {
          void Promise.resolve(viewerPeer.pc.addIceCandidate(candidate)).catch(() => {});
        } else {
          viewerPeer.pendingIce.push(candidate);
        }
        return true;
      }
    }

    return false;
  }

  function hydrateFromWelcome(targetSpotId, rawScreen) {
    const normalized = normalizeMeetingScreenShare(rawScreen);
    if (!normalized) return false;
    const selfId = getSelfId?.() ?? null;
    if (selfId && normalized.presenterId === selfId) return false;
    beginViewerSession(targetSpotId, normalized);
    return true;
  }

  function handleZoneExit(prevSpotId) {
    if (!prevSpotId || spotId !== prevSpotId) return;
    if (role === 'presenter') {
      teardown({ emitStop: true });
    } else {
      teardown({ emitStop: false });
    }
  }

  function handlePeerBlocked(peerId) {
    if (typeof peerId !== 'string' || !peerId) return false;
    if (role === 'presenter') {
      if (closePresenterPeer(peerId)) {
        rebalancePresenterBitrates();
        emitState();
        return true;
      }
      return false;
    }
    if (role === 'viewer' && presenterId === peerId) {
      teardown({ emitStop: false });
      return true;
    }
    return false;
  }

  function reset() {
    teardown({ emitStop: false });
  }

  return {
    getState,
    startShare,
    stopShare,
    forceStopRemote,
    handleScreenPacket,
    handleSignalPacket,
    hydrateFromWelcome,
    handleZoneExit,
    handlePeerBlocked,
    reset,
  };
}
