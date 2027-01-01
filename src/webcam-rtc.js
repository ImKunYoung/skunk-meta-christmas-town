import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  normalizeWebcamBlurMode,
  WEBCAM_MAX_REMOTE_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_NARROW,
  WEBCAM_MAX_REMOTE_NARROW,
} from '../shared/webcam.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { getWebcamVideoProfile, openWebcamStream, stopWebcamStream } from './webcam.js';
import {
  isWebcamGalleryEligiblePeer,
  paginateWebcamGalleryEntries,
  sortWebcamGalleryEntries,
} from './webcam-gallery-order.js';

const DEFAULT_WEBCAM_ICE_SERVERS = Object.freeze([
  Object.freeze({ urls: 'stun:stun.l.google.com:19302' }),
]);

function normalizeIceServers(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const urls = Array.isArray(entry.urls)
      ? entry.urls.filter((u) => typeof u === 'string' && u.trim())
      : typeof entry.urls === 'string' && entry.urls.trim()
        ? entry.urls.trim()
        : null;
    if (!urls || (Array.isArray(urls) && urls.length === 0)) continue;
    const server = { urls };
    if (typeof entry.username === 'string' && entry.username) server.username = entry.username;
    if (typeof entry.credential === 'string' && entry.credential) {
      server.credential = entry.credential;
    }
    out.push(server);
  }
  return out;
}

export function createProximityWebcamController({
  getSelf = () => null,
  others = null,
  getVoice = () => null,
  blockedPeers = null,
  isQuietMode = () => false,
  isGhostMode = () => false,
  isNarrowViewport = () => false,
  galleryExpanded: initialGalleryExpanded = false,
  pageIndex: initialPageIndex = 0,
  pinnedPeerId: initialPinnedPeerId = null,
  getIceServers = () => DEFAULT_WEBCAM_ICE_SERVERS,
  isCamerasLockedForSelf = () => false,
  sendCameraState = () => false,
  sendRtcSignal = () => false,
  onStateChange = null,
  onError = null,
  onBlurFallback = null,
  onTrackEnded = null,
  loadBlurProcessor = null,
  computeRange = computePeerVoiceRange,
  mediaDevices = null,
  PeerConnection = null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  let enabled = false;
  let pending = false;
  let rawStream = null;
  let localStream = null;
  let blurProcessor = null;
  let blurMode = 'off';
  let preferredBlurMode = 'light';
  let blurPending = false;
  let blurState = 'idle';
  let blurFailureReason = null;
  let selectedDeviceId = '';
  let lowBandwidth = false;
  let hideIncomingVideo = false;
  let mirrored = true;
  let lastErrorReason = null;
  let generation = 0;
  let blurGeneration = 0;
  let galleryExpanded = Boolean(initialGalleryExpanded);
  let pageIndex = Math.max(0, Math.floor(Number(initialPageIndex) || 0));
  let pinnedPeerId = initialPinnedPeerId || null;

  // Map<peerId, { pc, sender, remoteStream, pendingIce, makingOffer, ignoreOffer, polite }>
  const peers = new Map();

  function resolvePeerConnectionCtor() {
    return (
      PeerConnection ??
      win?.RTCPeerConnection ??
      (typeof RTCPeerConnection !== 'undefined' ? RTCPeerConnection : null)
    );
  }

  function resolveIceServers() {
    const parsed = normalizeIceServers(getIceServers?.());
    return parsed.length > 0 ? parsed : DEFAULT_WEBCAM_ICE_SERVERS;
  }

  function emitState() {
    onStateChange?.(getState());
  }

  function getRemoteStreams() {
    const map = new Map();
    for (const [peerId, entry] of peers) {
      if (entry.remoteStream) {
        map.set(peerId, entry.remoteStream);
      }
    }
    return map;
  }

  function getState() {
    return {
      enabled,
      pending,
      localStream,
      selectedDeviceId,
      lowBandwidth,
      hideIncomingVideo,
      mirrored,
      blurMode,
      preferredBlurMode,
      blurPending,
      blurState,
      blurPaused: blurState === 'blur_failed_paused',
      blurFailureReason,
      errorReason: lastErrorReason,
      remoteStreams: getRemoteStreams(),
      peerCount: peers.size,
    };
  }

  async function resolveCreateBlurProcessor({ warm = false } = {}) {
    if (typeof loadBlurProcessor === 'function') {
      return loadBlurProcessor();
    }
    const mod = await import('./webcam-blur.js');
    if (warm && typeof mod.warmWebcamBlurSegmenter === 'function') {
      void mod.warmWebcamBlurSegmenter({ win, doc: win?.document ?? null }).catch(() => {});
    }
    return mod.createWebcamBlurProcessor;
  }

  function stopBlurProcessorOnly() {
    if (blurProcessor) {
      blurProcessor.stop();
      blurProcessor = null;
    }
  }

  function syncLocalTrackToAllPeers() {
    for (const entry of peers.values()) {
      void syncLocalTrackToPeer(entry);
    }
  }

  function pauseOutboundForBlurFailure(reason, { wasEnabled = false } = {}) {
    stopBlurProcessorOnly();
    pending = false;
    blurPending = false;
    blurState = 'blur_failed_paused';
    blurFailureReason = reason || 'blur_init_failed';
    enabled = false;
    localStream = null;
    syncLocalTrackToAllPeers();
    for (const [peerId] of [...peers]) {
      const peer = others?.get?.(peerId);
      if (hideIncomingVideo || peer?.camera !== true) {
        closePeer(peerId, { emit: false });
      }
    }
    if (wasEnabled) {
      sendCameraState(false);
    }
    onBlurFallback?.(blurFailureReason);
    emitState();
  }

  function handleRuntimeBlurFailure(reason, myGen, myBlurGen) {
    if (myGen !== generation || myBlurGen !== blurGeneration) return;
    pauseOutboundForBlurFailure(reason || 'blur_failed', { wasEnabled: enabled });
  }

  async function createStartedBlurProcessor(
    stream,
    mode,
    myGen,
    myBlurGen,
    preloadedCreatorPromise = null,
  ) {
    let createProcessor;
    try {
      createProcessor = await (preloadedCreatorPromise ?? resolveCreateBlurProcessor());
    } catch (err) {
      if (myGen !== generation || myBlurGen !== blurGeneration) {
        return { ok: false, reason: 'cancelled', processor: null, stream: null };
      }
      return {
        ok: false,
        reason: err?.message || 'blur_module_load_failed',
        processor: null,
        stream: null,
      };
    }
    if (myGen !== generation || myBlurGen !== blurGeneration) {
      return { ok: false, reason: 'cancelled', processor: null, stream: null };
    }
    if (typeof createProcessor !== 'function') {
      return {
        ok: false,
        reason: 'blur_processor_unavailable',
        processor: null,
        stream: null,
      };
    }
    const processor = createProcessor({
      rawStream: stream,
      blurMode: mode,
      lowBandwidth,
      profile: getWebcamVideoProfile({ lowBandwidth }),
      win,
      onError: (reason) => handleRuntimeBlurFailure(reason, myGen, myBlurGen),
    });
    try {
      const processedStream = await processor.start();
      if (myGen !== generation || myBlurGen !== blurGeneration) {
        processor.stop();
        return { ok: false, reason: 'cancelled', processor: null, stream: null };
      }
      return { ok: true, reason: 'ok', processor, stream: processedStream };
    } catch (err) {
      processor.stop();
      if (myGen !== generation || myBlurGen !== blurGeneration) {
        return { ok: false, reason: 'cancelled', processor: null, stream: null };
      }
      return {
        ok: false,
        reason: err?.message || 'blur_init_failed',
        processor: null,
        stream: null,
      };
    }
  }

  async function applySenderParameters(sender) {
    if (!sender || typeof sender.getParameters !== 'function') return;
    if (typeof sender.setParameters !== 'function') return;
    const profile = getWebcamVideoProfile({ lowBandwidth });
    try {
      const params = sender.getParameters() ?? {};
      if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = profile.maxBitrateBps;
      params.encodings[0].maxFramerate = profile.frameRate;
      await sender.setParameters(params);
    } catch {
      // Some browsers/mocks reject dynamic encoding parameter updates.
    }
  }

  function closePeer(peerId, { emit = true } = {}) {
    const entry = peers.get(peerId);
    if (!entry) return false;
    peers.delete(peerId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close?.();
    } catch {
      // Ignore close errors.
    }
    if (emit) emitState();
    return true;
  }

  function closeAllPeers({ emit = true } = {}) {
    let closedAny = false;
    for (const peerId of [...peers.keys()]) {
      if (closePeer(peerId, { emit: false })) {
        closedAny = true;
      }
    }
    if (closedAny && emit) emitState();
  }

  function isPeerBlockedOrMuted(peerId) {
    if (blockedPeers?.has?.(peerId)) return true;
    if (getVoice?.()?.isPeerMuted?.(peerId)) return true;
    return false;
  }

  function computeEligiblePeerIds(rangeByPeer = null) {
    const self = getSelf?.() ?? null;
    if (!self || !others || isQuietMode() || isGhostMode()) return new Set();
    if (hideIncomingVideo && !enabled) return new Set();
    let rangeOpts;
    const galleryEntries = [];
    const outboundOnlyCandidates = [];
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      if (isPeerBlockedOrMuted(peer.id)) continue;
      const galleryEligible = isWebcamGalleryEligiblePeer(peer);
      if (!galleryEligible && !enabled) continue;
      let range = rangeByPeer?.get?.(peer.id);
      if (!range) {
        if (rangeOpts === undefined) {
          rangeOpts = {
            zones: DEFAULT_PRIVATE_VOICE_ZONES,
            selfZone: resolvePrivateVoiceZone(self, DEFAULT_PRIVATE_VOICE_ZONES),
            spotlightZones: DEFAULT_SPOTLIGHT_VOICE_ZONES,
            selfSpotlight: resolveSpotlightVoiceZone(self, DEFAULT_SPOTLIGHT_VOICE_ZONES),
          };
        }
        range = computeRange(self, peer, rangeOpts);
      }
      if (!range.inRange && !range.outboundInRange) continue;
      if (galleryEligible) {
        galleryEntries.push({ peer, range });
      } else if (enabled) {
        outboundOnlyCandidates.push({ peer, range });
      }
    }

    const narrow = Boolean(isNarrowViewport());
    const compactMax = narrow ? WEBCAM_MAX_REMOTE_NARROW : WEBCAM_MAX_REMOTE_DESKTOP;
    const expandedMax = narrow
      ? WEBCAM_MAX_REMOTE_EXPANDED_NARROW
      : WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP;
    const maxPeers = galleryExpanded ? expandedMax : compactMax;

    const sortedGalleryEntries = sortWebcamGalleryEntries(galleryEntries, { pinnedPeerId });
    const { visibleEntries } = paginateWebcamGalleryEntries(sortedGalleryEntries, {
      galleryExpanded,
      pageIndex,
      pinnedPeerId,
      compactMax,
      expandedMax,
    });

    const result = new Set();
    for (const { peer } of visibleEntries) {
      if (peer.camera === true || enabled) {
        result.add(peer.id);
      }
    }

    if (enabled && result.size < maxPeers) {
      for (const { peer } of sortedGalleryEntries) {
        if (result.size >= maxPeers) break;
        if (peer.camera !== true) {
          result.add(peer.id);
        }
      }
      if (result.size < maxPeers && outboundOnlyCandidates.length > 0) {
        const sortedOutboundOnly = sortWebcamGalleryEntries(outboundOnlyCandidates, {
          pinnedPeerId,
        });
        for (const { peer } of sortedOutboundOnly) {
          if (result.size >= maxPeers) break;
          result.add(peer.id);
        }
      }
    }
    return result;
  }

  function ensurePeerEntry(peerId) {
    const existing = peers.get(peerId);
    if (existing) return existing;
    const Ctor = resolvePeerConnectionCtor();
    if (!Ctor) return null;
    const selfId = getSelf?.()?.id ?? '';
    const polite = String(selfId) > String(peerId);
    const pc = new Ctor({ iceServers: resolveIceServers() });
    const entry = {
      peerId,
      pc,
      sender: null,
      remoteStream: null,
      pendingIce: [],
      makingOffer: false,
      ignoreOffer: false,
      polite,
    };

    if (localStream) {
      const track = localStream.getVideoTracks?.()[0];
      if (track && typeof pc.addTrack === 'function') {
        entry.sender = pc.addTrack(track, localStream);
        void applySenderParameters(entry.sender);
      }
    } else if (!hideIncomingVideo && typeof pc.addTransceiver === 'function') {
      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
      } catch {
        // Some mocks do not implement addTransceiver.
      }
    }

    pc.onicecandidate = (event) => {
      if (peers.get(peerId) !== entry) return;
      const cand = event?.candidate;
      if (!cand) return;
      sendRtcSignal({
        type: 'rtc_ice',
        targetId: peerId,
        candidate: {
          candidate: cand.candidate ?? '',
          sdpMid: cand.sdpMid ?? null,
          sdpMLineIndex: cand.sdpMLineIndex ?? null,
        },
      });
    };

    pc.ontrack = (event) => {
      if (peers.get(peerId) !== entry) return;
      if (hideIncomingVideo) {
        if (entry.remoteStream !== null) {
          entry.remoteStream = null;
          emitState();
        }
        return;
      }
      const stream =
        event?.streams?.[0] ??
        (event?.track && typeof MediaStream !== 'undefined'
          ? new MediaStream([event.track])
          : null);
      if (stream && entry.remoteStream !== stream) {
        entry.remoteStream = stream;
        emitState();
      }
    };

    const handleStateChange = () => {
      if (peers.get(peerId) !== entry) return;
      const state = pc.connectionState ?? pc.iceConnectionState;
      if (state === 'failed' || state === 'closed') {
        closePeer(peerId);
      }
    };
    pc.onconnectionstatechange = handleStateChange;
    pc.oniceconnectionstatechange = handleStateChange;

    peers.set(peerId, entry);
    return entry;
  }

  function syncPeerVideoTransceiverDirections(entry) {
    if (!entry?.pc || typeof entry.pc.getTransceivers !== 'function') return;
    try {
      for (const transceiver of entry.pc.getTransceivers()) {
        if (!transceiver) continue;
        if (hideIncomingVideo) {
          if (transceiver.direction === 'sendrecv') {
            transceiver.direction = 'sendonly';
          } else if (transceiver.direction === 'recvonly') {
            transceiver.direction = 'inactive';
          }
        } else if (transceiver.direction === 'sendonly') {
          transceiver.direction = 'sendrecv';
        } else if (transceiver.direction === 'inactive') {
          transceiver.direction = enabled ? 'sendrecv' : 'recvonly';
        }
      }
    } catch {
      // Ignore mocks or browsers that disallow transceiver direction mutation.
    }
  }

  async function initiateOffer(entry) {
    if (!entry || entry.makingOffer) return;
    entry.makingOffer = true;
    try {
      syncPeerVideoTransceiverDirections(entry);
      const offer = await entry.pc.createOffer({ offerToReceiveVideo: !hideIncomingVideo });
      if (peers.get(entry.peerId) !== entry) return;
      await entry.pc.setLocalDescription(offer);
      if (peers.get(entry.peerId) !== entry) return;
      sendRtcSignal({
        type: 'rtc_offer',
        targetId: entry.peerId,
        sdp: {
          type: entry.pc.localDescription?.type ?? 'offer',
          sdp: entry.pc.localDescription?.sdp ?? offer.sdp,
        },
      });
    } catch {
      // Ignore transient negotiation errors; next sync can retry.
    } finally {
      entry.makingOffer = false;
    }
  }

  async function syncLocalTrackToPeer(entry) {
    if (!entry) return;
    const track = localStream?.getVideoTracks?.()[0] ?? null;
    if (entry.sender && typeof entry.sender.replaceTrack === 'function') {
      try {
        await entry.sender.replaceTrack(track);
        if (track) await applySenderParameters(entry.sender);
        return;
      } catch {
        // Fall through to renegotiate if replaceTrack fails.
      }
    }
    if (track && !entry.sender && typeof entry.pc.addTrack === 'function') {
      entry.sender = entry.pc.addTrack(track, localStream);
      void applySenderParameters(entry.sender);
      void initiateOffer(entry);
    }
  }

  function applyGalleryState({
    galleryExpanded: nextExpanded,
    pageIndex: nextPage,
    pinnedPeerId: nextPinned,
  } = {}) {
    let changed = false;
    if (nextExpanded !== undefined) {
      const normalizedExpanded = Boolean(nextExpanded);
      if (normalizedExpanded !== galleryExpanded) {
        galleryExpanded = normalizedExpanded;
        changed = true;
      }
    }
    if (nextPage !== undefined) {
      const normalizedPage = Math.max(0, Math.floor(Number(nextPage) || 0));
      if (normalizedPage !== pageIndex) {
        pageIndex = normalizedPage;
        changed = true;
      }
    }
    if (nextPinned !== undefined) {
      const normalizedPinned = nextPinned || null;
      if (normalizedPinned !== pinnedPeerId) {
        pinnedPeerId = normalizedPinned;
        changed = true;
      }
    }
    return changed;
  }

  function setGalleryState(nextState = {}, { reconcile = true, rangeByPeer = null } = {}) {
    const changed = applyGalleryState(nextState);
    if (reconcile && changed) {
      reconcilePeers({ rangeByPeer });
    }
    return changed;
  }

  function reconcilePeers({
    rangeByPeer = null,
    galleryExpanded: nextExpanded,
    pageIndex: nextPage,
    pinnedPeerId: nextPinned,
    forceInitiate = false,
  } = {}) {
    applyGalleryState({
      galleryExpanded: nextExpanded,
      pageIndex: nextPage,
      pinnedPeerId: nextPinned,
    });
    const self = getSelf?.() ?? null;
    if (!self || !others) {
      closeAllPeers();
      return;
    }
    const eligible = computeEligiblePeerIds(rangeByPeer);
    let changed = false;

    for (const peerId of [...peers.keys()]) {
      if (!eligible.has(peerId)) {
        closePeer(peerId, { emit: false });
        changed = true;
      }
    }

    for (const peerId of eligible) {
      const existing = peers.get(peerId);
      if (!existing) {
        const entry = ensurePeerEntry(peerId);
        if (entry) {
          changed = true;
          const peer = others.get(peerId);
          // Initiate if forced (e.g., resuming incoming video), impolite side (smaller ID), or sending outbound-only
          const shouldInitiate =
            forceInitiate ||
            !entry.polite ||
            (enabled && (hideIncomingVideo || peer?.camera !== true));
          if (shouldInitiate) {
            void initiateOffer(entry);
          }
        }
      }
    }

    if (changed) emitState();
  }

  async function handleSignal(packet) {
    if (!packet || typeof packet !== 'object') return;
    const fromId = packet.fromId;
    const self = getSelf?.() ?? null;
    if (!self || !fromId || fromId === self.id) return;
    const peer = others?.get?.(fromId);
    if (!peer || isQuietMode() || isGhostMode() || isPeerBlockedOrMuted(fromId)) return;

    const range = computeRange(self, peer);
    if (!range.inRange && !range.outboundInRange) return;

    if (packet.type === 'rtc_offer') {
      if (hideIncomingVideo && !enabled) return;
      const entry = ensurePeerEntry(fromId);
      if (!entry) return;
      const offerCollision =
        entry.makingOffer || (entry.pc.signalingState && entry.pc.signalingState !== 'stable');
      entry.ignoreOffer = !entry.polite && offerCollision;
      if (entry.ignoreOffer) return;
      try {
        await entry.pc.setRemoteDescription(packet.sdp);
        if (peers.get(fromId) !== entry) return;
        for (const cand of entry.pendingIce.splice(0)) {
          await entry.pc.addIceCandidate?.(cand);
        }
        syncPeerVideoTransceiverDirections(entry);
        const answer = await entry.pc.createAnswer();
        if (peers.get(fromId) !== entry) return;
        await entry.pc.setLocalDescription(answer);
        if (peers.get(fromId) !== entry) return;
        sendRtcSignal({
          type: 'rtc_answer',
          targetId: fromId,
          sdp: {
            type: entry.pc.localDescription?.type ?? 'answer',
            sdp: entry.pc.localDescription?.sdp ?? answer.sdp,
          },
        });
      } catch {
        closePeer(fromId);
      }
      return;
    }

    const entry = peers.get(fromId);
    if (!entry) return;

    if (packet.type === 'rtc_answer') {
      try {
        await entry.pc.setRemoteDescription(packet.sdp);
        if (peers.get(fromId) !== entry) return;
        for (const cand of entry.pendingIce.splice(0)) {
          await entry.pc.addIceCandidate?.(cand);
        }
      } catch {
        closePeer(fromId);
      }
      return;
    }

    if (packet.type === 'rtc_ice') {
      if (entry.ignoreOffer) return;
      if (!packet.candidate) return;
      try {
        if (entry.pc.remoteDescription) {
          await entry.pc.addIceCandidate?.(packet.candidate);
        } else {
          entry.pendingIce.push(packet.candidate);
        }
      } catch {
        // Ignore stale ICE candidates.
      }
    }
  }

  function attachTrackEndedHandler(stream, streamGen) {
    const track = stream?.getVideoTracks?.()[0];
    if (!track) return;
    track.onended = () => {
      if (streamGen !== generation) return;
      if (!enabled && !pending && blurState !== 'blur_failed_paused') return;
      disable({ notifyServer: true });
      onTrackEnded?.();
    };
  }

  async function enable({ deviceId = selectedDeviceId, forceReopen = false } = {}) {
    if (isCamerasLockedForSelf()) {
      lastErrorReason = 'locked';
      onError?.('locked');
      emitState();
      return { ok: false, reason: 'locked' };
    }
    if (!forceReopen && enabled && localStream && deviceId === selectedDeviceId) {
      return { ok: true, reason: 'ok' };
    }
    const myGen = ++generation;
    const wasEnabled = enabled;
    const wantBlur = blurMode !== 'off';
    pending = true;
    blurPending = wantBlur;
    blurState = wantBlur ? 'preparing' : 'idle';
    blurFailureReason = null;
    lastErrorReason = null;
    emitState();

    let blurCreatorPromise = null;
    if (wantBlur) {
      blurCreatorPromise = resolveCreateBlurProcessor({ warm: true });
      void blurCreatorPromise.catch(() => {});
    }

    const result = await openWebcamStream({
      deviceId,
      lowBandwidth,
      mediaDevices,
      win,
      nav,
    });

    if (myGen !== generation) {
      if (result.stream) stopWebcamStream(result.stream);
      return { ok: false, reason: 'cancelled' };
    }

    if (!result.ok || !result.stream) {
      pending = false;
      blurPending = false;
      blurState = 'idle';
      lastErrorReason = result.reason;
      onError?.(result.reason);
      emitState();
      return { ok: false, reason: result.reason };
    }

    const nextRawStream = result.stream;
    const oldRawStream = rawStream;
    const oldBlurProcessor = blurProcessor;

    if (result.fellBack) {
      selectedDeviceId = '';
    } else if (deviceId !== undefined) {
      selectedDeviceId = deviceId;
    }
    const activeTrack = nextRawStream.getVideoTracks?.()[0];
    const actualDeviceId = activeTrack?.getSettings?.()?.deviceId;
    if (actualDeviceId && !selectedDeviceId) {
      selectedDeviceId = actualDeviceId;
    }

    const myBlurGen = ++blurGeneration;
    let nextLocalStream = nextRawStream;
    let nextBlurProcessor = null;

    if (wantBlur) {
      rawStream = nextRawStream;
      if (oldBlurProcessor) {
        oldBlurProcessor.stop();
        blurProcessor = null;
      }
      if (oldRawStream && oldRawStream !== rawStream) {
        stopWebcamStream(oldRawStream);
      }
      attachTrackEndedHandler(rawStream, myGen);
      // Keep localStream null and enabled false until blur succeeds; emit so HUD can show local-only preview.
      localStream = null;
      enabled = false;
      emitState();

      const blurRes = await createStartedBlurProcessor(
        nextRawStream,
        blurMode,
        myGen,
        myBlurGen,
        blurCreatorPromise,
      );
      if (myGen !== generation) {
        blurRes.processor?.stop();
        if (rawStream !== nextRawStream) {
          stopWebcamStream(nextRawStream);
        }
        return { ok: false, reason: 'cancelled' };
      }
      if (!blurRes.ok || !blurRes.stream) {
        pauseOutboundForBlurFailure(blurRes.reason || 'blur_init_failed', { wasEnabled });
        return {
          ok: false,
          reason: 'blur_failed_paused',
          blurReason: blurFailureReason,
          paused: true,
        };
      }
      nextBlurProcessor = blurRes.processor;
      nextLocalStream = blurRes.stream;
    } else {
      rawStream = nextRawStream;
      attachTrackEndedHandler(rawStream, myGen);
      if (oldBlurProcessor) {
        oldBlurProcessor.stop();
      }
      if (oldRawStream && oldRawStream !== rawStream) {
        stopWebcamStream(oldRawStream);
      }
    }

    blurProcessor = nextBlurProcessor;
    localStream = nextLocalStream;
    pending = false;
    blurPending = false;
    blurState = wantBlur ? 'active' : 'idle';
    blurFailureReason = null;
    enabled = true;

    syncLocalTrackToAllPeers();
    sendCameraState(true);
    reconcilePeers();
    emitState();
    return { ok: true, reason: 'ok', fellBack: result.fellBack };
  }

  function confirmStreamWithoutBlur() {
    if (blurState !== 'blur_failed_paused' || !rawStream) {
      return { ok: false, reason: 'not_paused' };
    }
    blurGeneration += 1;
    stopBlurProcessorOnly();
    blurMode = 'off';
    blurPending = false;
    blurState = 'idle';
    blurFailureReason = null;
    pending = false;
    localStream = rawStream;
    enabled = true;
    syncLocalTrackToAllPeers();
    sendCameraState(true);
    reconcilePeers();
    emitState();
    return { ok: true, enabled: true, blurMode: 'off' };
  }

  function disable({ notifyServer = true } = {}) {
    generation += 1;
    blurGeneration += 1;
    const wasEnabled = enabled;
    enabled = false;
    pending = false;
    blurPending = false;
    blurState = 'idle';
    blurFailureReason = null;
    stopBlurProcessorOnly();
    if (rawStream) {
      stopWebcamStream(rawStream);
      rawStream = null;
    } else if (localStream) {
      stopWebcamStream(localStream);
    }
    localStream = null;
    if (wasEnabled && notifyServer) {
      sendCameraState(false);
    }
    // Close peers that don't have their own remote camera on (or all peers when incoming video is paused)
    for (const [peerId] of [...peers]) {
      const peer = others?.get?.(peerId);
      if (hideIncomingVideo || peer?.camera !== true) {
        closePeer(peerId, { emit: false });
      } else {
        const entry = peers.get(peerId);
        if (entry?.sender && typeof entry.sender.replaceTrack === 'function') {
          void entry.sender.replaceTrack(null).catch(() => {});
        }
      }
    }
    emitState();
  }

  async function toggle() {
    if (enabled || pending || blurState === 'blur_failed_paused') {
      disable({ notifyServer: true });
      return { ok: true, enabled: false };
    }
    const res = await enable();
    return { ok: res.ok, enabled: res.ok, reason: res.reason, paused: Boolean(res.paused) };
  }

  async function setDeviceId(deviceId) {
    const nextId = typeof deviceId === 'string' ? deviceId : '';
    const changed = nextId !== selectedDeviceId;
    selectedDeviceId = nextId;
    if (!enabled) {
      emitState();
      return { ok: true, reason: 'ok' };
    }
    if (!changed && localStream) {
      return { ok: true, reason: 'ok' };
    }
    return enable({ deviceId: nextId, forceReopen: true });
  }

  async function setLowBandwidth(nextValue) {
    const next = Boolean(nextValue);
    if (next === lowBandwidth) return { ok: true };
    lowBandwidth = next;
    for (const entry of peers.values()) {
      if (entry.sender) {
        void applySenderParameters(entry.sender);
      }
    }
    if (enabled) {
      return enable({ deviceId: selectedDeviceId, forceReopen: true });
    }
    emitState();
    return { ok: true };
  }

  function setHideIncomingVideo(nextValue) {
    const next = Boolean(nextValue);
    if (next === hideIncomingVideo) return hideIncomingVideo;
    hideIncomingVideo = next;
    if (hideIncomingVideo) {
      if (!enabled) {
        closeAllPeers({ emit: false });
      } else {
        for (const entry of peers.values()) {
          entry.remoteStream = null;
          syncPeerVideoTransceiverDirections(entry);
          void initiateOffer(entry);
        }
      }
      reconcilePeers();
    } else {
      for (const entry of peers.values()) {
        syncPeerVideoTransceiverDirections(entry);
        void initiateOffer(entry);
      }
      reconcilePeers({ forceInitiate: true });
    }
    emitState();
    return hideIncomingVideo;
  }

  function setMirrored(nextValue) {
    mirrored = Boolean(nextValue);
    emitState();
    return mirrored;
  }

  function toggleMirrored() {
    return setMirrored(!mirrored);
  }

  async function setBlurMode(nextMode) {
    const normalized = normalizeWebcamBlurMode(nextMode);
    if (normalized !== 'off') {
      preferredBlurMode = normalized;
    }
    if (normalized === blurMode && !blurPending && blurState !== 'blur_failed_paused') {
      return { ok: true, blurMode };
    }
    const myGen = generation;
    const myBlurGen = ++blurGeneration;
    const wasPaused = blurState === 'blur_failed_paused';

    if (wasPaused) {
      if (normalized === 'off') {
        blurMode = 'off';
        pending = false;
        blurPending = false;
        blurState = 'idle';
        blurFailureReason = null;
        stopBlurProcessorOnly();
        if (rawStream) {
          stopWebcamStream(rawStream);
          rawStream = null;
        }
        localStream = null;
        enabled = false;
        emitState();
        return { ok: true, blurMode };
      }
      if (!rawStream) {
        blurMode = normalized;
        pending = false;
        blurPending = false;
        blurState = 'idle';
        blurFailureReason = null;
        emitState();
        return { ok: true, blurMode };
      }
    }

    if (!wasPaused && (!enabled || !rawStream)) {
      blurMode = normalized;
      if (normalized === 'off' && !enabled && rawStream) {
        stopBlurProcessorOnly();
        stopWebcamStream(rawStream);
        rawStream = null;
        localStream = null;
        pending = false;
      }
      blurPending = false;
      blurState = 'idle';
      blurFailureReason = null;
      emitState();
      return { ok: true, blurMode };
    }

    if (normalized === 'off') {
      blurMode = 'off';
      blurPending = false;
      blurState = 'idle';
      blurFailureReason = null;
      localStream = rawStream;
      syncLocalTrackToAllPeers();
      stopBlurProcessorOnly();
      emitState();
      return { ok: true, blurMode };
    }

    if (blurProcessor && !blurProcessor.stopped && blurProcessor.outputStream) {
      blurMode = normalized;
      blurPending = false;
      blurState = 'active';
      blurFailureReason = null;
      blurProcessor.setBlurMode(normalized);
      emitState();
      return { ok: true, blurMode };
    }

    // Do not emit active blurMode before createStartedBlurProcessor succeeds when live-streaming;
    // when retrying from blur_failed_paused, update blurMode so the privacy gate names the retried effect.
    const wasEnabled = enabled;
    if (wasPaused) {
      blurMode = normalized;
      pending = true;
    }
    blurPending = true;
    blurState = 'preparing';
    blurFailureReason = null;
    emitState();

    const blurRes = await createStartedBlurProcessor(rawStream, normalized, myGen, myBlurGen);
    if (myGen !== generation || myBlurGen !== blurGeneration) {
      blurRes.processor?.stop();
      return { ok: false, reason: 'cancelled', blurMode };
    }
    if (!blurRes.ok || !blurRes.stream) {
      pauseOutboundForBlurFailure(blurRes.reason || 'blur_init_failed', { wasEnabled });
      return {
        ok: false,
        reason: 'blur_failed_paused',
        blurReason: blurFailureReason,
        blurMode,
        paused: true,
      };
    }
    const oldProcessor = blurProcessor;
    blurProcessor = blurRes.processor;
    blurMode = normalized;
    pending = false;
    blurPending = false;
    blurState = 'active';
    blurFailureReason = null;
    localStream = blurRes.stream;
    enabled = true;
    syncLocalTrackToAllPeers();
    if (!wasEnabled) {
      sendCameraState(true);
      reconcilePeers();
    }
    if (oldProcessor && oldProcessor !== blurProcessor) {
      oldProcessor.stop();
    }
    emitState();
    return { ok: true, blurMode };
  }

  function toggleBlur() {
    const next = blurMode === 'off' ? preferredBlurMode : 'off';
    return setBlurMode(next);
  }

  function handlePeerCameraState(peerId, isCameraOn) {
    if (!peerId) return;
    if (!isCameraOn) {
      const entry = peers.get(peerId);
      if (entry) {
        entry.remoteStream = null;
        if (!enabled) {
          closePeer(peerId, { emit: false });
        }
        emitState();
      }
      return;
    }
    reconcilePeers();
  }

  function handlePeerLeft(peerId) {
    closePeer(peerId);
  }

  function handlePeerBlockedOrMuted(peerId) {
    closePeer(peerId);
  }

  function reset({ notifyServer = false } = {}) {
    generation += 1;
    blurGeneration += 1;
    const wasEnabled = enabled;
    enabled = false;
    pending = false;
    blurPending = false;
    blurState = 'idle';
    blurFailureReason = null;
    lastErrorReason = null;
    galleryExpanded = false;
    pageIndex = 0;
    pinnedPeerId = null;
    stopBlurProcessorOnly();
    if (rawStream) {
      stopWebcamStream(rawStream);
      rawStream = null;
    } else if (localStream) {
      stopWebcamStream(localStream);
    }
    localStream = null;
    closeAllPeers({ emit: false });
    if (wasEnabled && notifyServer) {
      sendCameraState(false);
    }
    emitState();
  }

  return {
    get enabled() {
      return enabled;
    },
    get pending() {
      return pending;
    },
    get localStream() {
      return localStream;
    },
    get rawStream() {
      return rawStream;
    },
    get selectedDeviceId() {
      return selectedDeviceId;
    },
    get lowBandwidth() {
      return lowBandwidth;
    },
    get hideIncomingVideo() {
      return hideIncomingVideo;
    },
    get mirrored() {
      return mirrored;
    },
    get blurMode() {
      return blurMode;
    },
    get preferredBlurMode() {
      return preferredBlurMode;
    },
    get blurPending() {
      return blurPending;
    },
    get blurState() {
      return blurState;
    },
    get blurPaused() {
      return blurState === 'blur_failed_paused';
    },
    get blurFailureReason() {
      return blurFailureReason;
    },
    get galleryExpanded() {
      return galleryExpanded;
    },
    get pageIndex() {
      return pageIndex;
    },
    get pinnedPeerId() {
      return pinnedPeerId;
    },
    getState,
    getRemoteStreams,
    setGalleryState,
    enable,
    confirmStreamWithoutBlur,
    disable,
    toggle,
    setDeviceId,
    setLowBandwidth,
    setHideIncomingVideo,
    setMirrored,
    toggleMirrored,
    setBlurMode,
    toggleBlur,
    reconcilePeers,
    handleSignal,
    handlePeerCameraState,
    handlePeerLeft,
    handlePeerBlockedOrMuted,
    reset,
  };
}
