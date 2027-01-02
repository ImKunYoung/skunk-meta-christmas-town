import {
  decodeSample,
  VOICE_BACKLOG,
  VOICE_FRAME_MS,
  VOICE_HEADER_BYTES,
  VOICE_ID_BYTES,
  VOICE_RATE,
  VOICE_SAMPLES,
} from '../shared/voice.js';
import { safeDisconnect } from './audio-node.js';
import { applyAudioOutputDevice, supportsAudioOutputSelection } from './audio-output.js';
import { t } from './i18n-core.js';
import captureUrl from './voice-capture.js?worker&url';
import playbackUrl from './voice-playback.js?worker&url';

const decoder = new TextDecoder();
const MAX_PEER_ID_CACHE_ENTRIES = 256;

function hashPeerIdBytes(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < VOICE_ID_BYTES; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function peerIdBytesMatch(frame, cached) {
  for (let i = 0; i < VOICE_ID_BYTES; i++) {
    if (frame[i] !== cached[i]) return false;
  }
  return true;
}
const FRAME_SECONDS = VOICE_SAMPLES / VOICE_RATE;
const START_DELAY = 0.06;
const MAX_QUEUE = 0.12;
const IDLE_PANNER_GRACE_SECONDS = 1.5;
const SPEAKING_THROTTLE_MS = 150;
const MUTED_SPEECH_FRAMES = Math.round(480 / VOICE_FRAME_MS); // 12 * 40 ms = 480 ms sustained speech.
const MUTED_SPEECH_COOLDOWN_MS = 12_000;
const MAX_LOOPBACK_GAIN = 0.45;
const LOOPBACK_DELAY_SECONDS = 0.15;
const MAX_TEST_DURATION_MS = 10_000;
const MIN_PEER_VOLUME = 0;
const MAX_PEER_VOLUME = 2;
const DEFAULT_PEER_VOLUME = 1;
const BACKPRESSURE_WINDOW_MS = 2_000;
const BACKPRESSURE_DROP_THRESHOLD = 3;
const BACKPRESSURE_RECOVERY_MS = 3_000;

function stopTracks(stream) {
  for (const track of stream.getTracks()) track.stop();
}

function resolveCaptureErrorKey(error, isFallback) {
  if (error?.name === 'NotAllowedError') return 'voice.denied';
  if (error?.name === 'NotFoundError') return 'voice.noDevice';
  return isFallback ? 'voice.disconnected' : 'voice.failed';
}

function lookupPeer(peers, id) {
  if (!peers) return null;
  if (peers instanceof Map) return peers.get(id) ?? null;
  if (typeof peers === 'object') return peers[id] ?? null;
  return null;
}

function hasPeer(peers, id) {
  if (!peers) return false;
  if (peers instanceof Map) return peers.has(id);
  if (typeof peers === 'object') return Object.hasOwn(peers, id);
  return false;
}

function applyListenerPose(listenerNode, x, floor, north, yaw, prevPose, initialized) {
  if (!listenerNode) return;
  const y = floor;
  const z = -north;
  if (listenerNode.positionX && listenerNode.positionY && listenerNode.positionZ) {
    if (!initialized) {
      listenerNode.positionX.value = x;
      listenerNode.positionY.value = y;
      listenerNode.positionZ.value = z;
    } else {
      if (x !== prevPose.x) listenerNode.positionX.value = x;
      if (floor !== prevPose.floor) listenerNode.positionY.value = y;
      if (north !== prevPose.north) listenerNode.positionZ.value = z;
    }
  }

  if (
    listenerNode.forwardX &&
    listenerNode.forwardY &&
    listenerNode.forwardZ &&
    listenerNode.upX &&
    listenerNode.upY &&
    listenerNode.upZ
  ) {
    if (!initialized) {
      listenerNode.forwardX.value = Math.sin(yaw);
      listenerNode.forwardY.value = 0;
      listenerNode.forwardZ.value = -Math.cos(yaw);
      listenerNode.upX.value = 0;
      listenerNode.upY.value = 1;
      listenerNode.upZ.value = 0;
    } else if (yaw !== prevPose.yaw) {
      listenerNode.forwardX.value = Math.sin(yaw);
      listenerNode.forwardZ.value = -Math.cos(yaw);
    }
  }
}

function applyPannerCoords(entry, peer, listenerPose) {
  if (!entry?.node) return;
  const hasCoords =
    peer !== null &&
    Number.isFinite(peer.x) &&
    Number.isFinite(peer.north) &&
    Number.isFinite(peer.floor);
  const peerX = hasCoords ? peer.x : listenerPose.x;
  const peerNorth = hasCoords ? peer.north : listenerPose.north;
  const peerFloor = hasCoords ? peer.floor : listenerPose.floor;

  const px = peerX;
  const py = peerFloor;
  const pz = -peerNorth;
  if (entry.node.positionX && entry.node.positionY && entry.node.positionZ) {
    if (!entry.synced) {
      entry.node.positionX.value = px;
      entry.node.positionY.value = py;
      entry.node.positionZ.value = pz;
      entry.x = px;
      entry.y = py;
      entry.z = pz;
      entry.synced = true;
    } else {
      if (px !== entry.x) {
        entry.node.positionX.value = px;
        entry.x = px;
      }
      if (py !== entry.y) {
        entry.node.positionY.value = py;
        entry.y = py;
      }
      if (pz !== entry.z) {
        entry.node.positionZ.value = pz;
        entry.z = pz;
      }
    }
  }
}

export function createVoice(
  initialConnection,
  showMic,
  {
    onPlaybackBlocked,
    onSpeaking,
    onMutedSpeech,
    onInputLevel,
    onTestStateChange,
    onPermissionChange,
    onMicFallback,
    onTransmitChange,
    onBackpressure,
    backpressureWindowMs = BACKPRESSURE_WINDOW_MS,
    backpressureThreshold = BACKPRESSURE_DROP_THRESHOLD,
    backpressureRecoveryMs = BACKPRESSURE_RECOVERY_MS,
    now = () => performance.now(),
  } = {},
) {
  let connection = initialConnection;
  const context = typeof AudioContext === 'function' ? new AudioContext() : null;
  const voiceGain = context ? context.createGain() : null;
  const peerPanners = new Map();
  const listenerPose = { x: 0, north: 0, floor: 0, yaw: 0 };
  let listenerSynced = false;
  let lastPeers = null;
  const scheduled = new Map();
  let volume = 1;
  let selectedDeviceId = '';
  let selectedOutputDeviceId = '';
  let audioProcessing = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  let mode = 'toggle';
  let transmitting = false;
  let pttActive = false;
  let ptmActive = false;
  let capture;
  let testCapture;
  let testTimer;
  let worklet;
  let muted = false;
  let blocked = false;
  let speaking = false;
  let lastSpeakingSentAt = -Infinity;
  let speakingTimer;
  let mutedSpeechFrames = 0;
  const dropTimestamps = [];
  let backpressureActive = false;
  let backpressureRecoveryTimer = null;
  let totalDropped = 0;
  let lastMutedSpeechAt = -Infinity;
  let lastInputLevel = null;
  let quietMode = false;
  let ghostMode = false;
  let permissionStatus = null;
  let closed = false;
  const mutedPeers = new Set();
  const blockedPeers = new Set();
  const peerGains = new Map();
  const peerGainNodes = new Map();
  const peerPlaybackNodes = new Map();
  const peerIdCache = new Map();
  const peerIdHashById = new Map();
  let playbackWorkletReady = false;
  let playbackWorkletFailed = false;

  if (context?.audioWorklet && typeof AudioWorkletNode === 'function') {
    try {
      Promise.resolve(context.audioWorklet.addModule(playbackUrl))
        .then(() => {
          if (!closed) playbackWorkletReady = true;
        })
        .catch(() => {
          playbackWorkletFailed = true;
        });
    } catch {
      playbackWorkletFailed = true;
    }
  }

  function resolvePeerId(headerBytes) {
    const hash = hashPeerIdBytes(headerBytes);
    let entry = peerIdCache.get(hash);
    while (entry) {
      if (peerIdBytesMatch(headerBytes, entry.bytes)) return entry.id;
      entry = entry.next;
    }
    if (peerIdHashById.size >= MAX_PEER_ID_CACHE_ENTRIES) {
      peerIdCache.clear();
      peerIdHashById.clear();
    }
    const bytes = new Uint8Array(VOICE_ID_BYTES);
    bytes.set(headerBytes);
    const id = decoder.decode(bytes);
    const nextEntry = { id, bytes, next: peerIdCache.get(hash) ?? null };
    peerIdCache.set(hash, nextEntry);
    peerIdHashById.set(id, hash);
    return id;
  }

  function removePeerIdCacheEntry(id) {
    const hash = peerIdHashById.get(id);
    if (hash === undefined) return;
    peerIdHashById.delete(id);
    let prev = null;
    let entry = peerIdCache.get(hash) ?? null;
    while (entry) {
      if (entry.id === id) {
        if (prev) {
          prev.next = entry.next;
        } else if (entry.next) {
          peerIdCache.set(hash, entry.next);
        } else {
          peerIdCache.delete(hash);
        }
        return;
      }
      prev = entry;
      entry = entry.next;
    }
  }

  function clearPeerIdCache() {
    peerIdCache.clear();
    peerIdHashById.clear();
  }

  if (typeof navigator !== 'undefined' && typeof navigator.permissions?.query === 'function') {
    try {
      Promise.resolve(navigator.permissions.query({ name: 'microphone' }))
        .then((status) => {
          if (closed || !status) return;
          permissionStatus = status;
          if (typeof onPermissionChange === 'function') {
            permissionStatus.onchange = () => {
              if (closed) return;
              onPermissionChange(status.state);
            };
          }
        })
        .catch(() => {});
    } catch {
      // Ignore Permissions API errors on unsupported browsers (e.g., Safari).
    }
  }

  function isPeerMuted(id) {
    return mutedPeers.has(id);
  }

  function setPeerMuted(id, nextMuted) {
    if (nextMuted) {
      mutedPeers.add(id);
      scheduled.delete(id);
      removePeerPanner(id);
    } else {
      mutedPeers.delete(id);
    }
    return mutedPeers.has(id);
  }

  function togglePeerMuted(id) {
    return setPeerMuted(id, !mutedPeers.has(id));
  }

  function getPeerVolume(id) {
    if (typeof id !== 'string' || !id) return DEFAULT_PEER_VOLUME;
    return peerGains.get(id) ?? DEFAULT_PEER_VOLUME;
  }

  function setPeerVolume(id, level) {
    if (typeof id !== 'string' || !id) return DEFAULT_PEER_VOLUME;
    const num = Number(level);
    const next = Number.isFinite(num)
      ? Math.max(MIN_PEER_VOLUME, Math.min(MAX_PEER_VOLUME, num))
      : num === Infinity
        ? MAX_PEER_VOLUME
        : num === -Infinity
          ? MIN_PEER_VOLUME
          : getPeerVolume(id);
    if (next === DEFAULT_PEER_VOLUME) {
      peerGains.delete(id);
    } else {
      peerGains.set(id, next);
    }
    const node = peerGainNodes.get(id);
    if (node) node.gain.value = next;
    return next;
  }

  function removePeerGainNode(id) {
    const node = peerGainNodes.get(id);
    if (!node) return;
    safeDisconnect(node);
    peerGainNodes.delete(id);
  }

  function getOrCreatePeerGainNode(id, destination) {
    if (!context) return null;
    let node = peerGainNodes.get(id);
    if (!node) {
      node = context.createGain();
      node.gain.value = getPeerVolume(id);
      node.connect(destination ?? voiceGain ?? context.destination);
      peerGainNodes.set(id, node);
    }
    return node;
  }

  function setPeerBlocked(id, nextBlocked) {
    if (nextBlocked) {
      blockedPeers.add(id);
      scheduled.delete(id);
      removePeerPanner(id);
    } else {
      blockedPeers.delete(id);
    }
    return blockedPeers.has(id);
  }

  function setBlockedPeers(ids) {
    blockedPeers.clear();
    if (ids) {
      for (const id of ids) {
        if (typeof id === 'string' && id) {
          blockedPeers.add(id);
          scheduled.delete(id);
          removePeerPanner(id);
        }
      }
    }
  }

  function setQuietMode(next) {
    quietMode = Boolean(next);
    if (quietMode) {
      scheduled.clear();
      reclaimAllPeerPanners();
      setBlocked(false);
      if (capture) stop();
    }
    return quietMode;
  }

  function setGhostMode(next) {
    ghostMode = Boolean(next);
    if (ghostMode) {
      scheduled.clear();
      reclaimAllPeerPanners();
      setBlocked(false);
      mutedSpeechFrames = 0;
      emitInputLevel(0);
      updateSpeaking(false);
    }
    return ghostMode;
  }

  function setBlocked(next) {
    if (blocked === next) return;
    blocked = next;
    onPlaybackBlocked?.(blocked);
  }

  context?.addEventListener?.('statechange', () => {
    if (context.state === 'running') setBlocked(false);
  });

  function applyGain() {
    if (voiceGain) voiceGain.gain.value = muted ? 0 : volume;
    if (testCapture?.loopbackGain) {
      testCapture.loopbackGain.gain.value = computeLoopbackGain();
    }
  }

  function computeLoopbackGain() {
    return Math.min(MAX_LOOPBACK_GAIN, Math.max(0.2, volume * MAX_LOOPBACK_GAIN));
  }

  if (voiceGain) {
    applyGain();
    voiceGain.connect(context.destination);
  }

  function removePeerPlaybackNode(id) {
    const node = peerPlaybackNodes.get(id);
    if (!node) return;
    try {
      node.port?.postMessage?.(null);
    } catch {
      // Ignore errors if the worklet port is already closed.
    }
    try {
      node.port?.close?.();
    } catch {
      // Ignore errors if the worklet port is already closed.
    }
    safeDisconnect(node);
    peerPlaybackNodes.delete(id);
  }

  function getOrCreatePeerPlaybackNode(id, destination) {
    if (!context || !playbackWorkletReady || playbackWorkletFailed || closed) return null;
    if (typeof AudioWorkletNode !== 'function') return null;
    let node = peerPlaybackNodes.get(id);
    if (!node) {
      try {
        node = new AudioWorkletNode(context, 'voice-playback', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
      } catch {
        playbackWorkletFailed = true;
        return null;
      }
      node.connect(destination ?? voiceGain ?? context.destination);
      peerPlaybackNodes.set(id, node);
    }
    return node;
  }

  function removePeerPanner(id) {
    removePeerPlaybackNode(id);
    const entry = peerPanners.get(id);
    if (entry) {
      safeDisconnect(entry.node);
      peerPanners.delete(id);
    }
    // The per-peer gain feeds the panner, so it is torn down with it; saved peer
    // volume stays in peerGains and is reapplied when the peer is heard again.
    removePeerGainNode(id);
  }

  function reclaimAllPeerPanners() {
    for (const id of peerPanners.keys()) {
      removePeerPanner(id);
    }
    peerPanners.clear();
    for (const id of peerPlaybackNodes.keys()) {
      removePeerPlaybackNode(id);
    }
    for (const id of peerGainNodes.keys()) {
      removePeerGainNode(id);
    }
  }

  function clearPeerPanners() {
    reclaimAllPeerPanners();
    lastPeers = null;
  }

  function getOrCreatePeerPanner(id) {
    if (!context) return null;
    const existing = peerPanners.get(id);
    if (existing) return existing;
    const dest = voiceGain ?? context.destination;
    if (typeof context.createPanner === 'function') {
      const node = context.createPanner();
      node.panningModel = 'HRTF';
      node.rolloffFactor = 0;
      node.connect(dest);
      const entry = { node, synced: false, x: 0, y: 0, z: 0 };
      peerPanners.set(id, entry);
      return entry;
    }
    return null;
  }

  function updateSpatial(listener, peers) {
    if (!context || closed) return;
    const lx = Number.isFinite(listener?.x) ? listener.x : 0;
    const lnorth = Number.isFinite(listener?.north) ? listener.north : 0;
    const lfloor = Number.isFinite(listener?.floor) ? listener.floor : 0;
    const lyaw = Number.isFinite(listener?.yaw) ? listener.yaw : 0;

    if (
      !listenerSynced ||
      lx !== listenerPose.x ||
      lnorth !== listenerPose.north ||
      lfloor !== listenerPose.floor ||
      lyaw !== listenerPose.yaw
    ) {
      applyListenerPose(context.listener, lx, lfloor, lnorth, lyaw, listenerPose, listenerSynced);
      listenerPose.x = lx;
      listenerPose.north = lnorth;
      listenerPose.floor = lfloor;
      listenerPose.yaw = lyaw;
      listenerSynced = true;
    }

    const hasPeersArg = peers !== undefined;
    if (hasPeersArg) {
      lastPeers = peers;
    }
    if (peerPanners.size === 0 && peerPlaybackNodes.size === 0) return;

    const now = context.currentTime;
    for (const [id, entry] of peerPanners) {
      if (hasPeersArg && !hasPeer(peers, id)) {
        removePeerPanner(id);
        scheduled.delete(id);
        continue;
      }
      const endTime = scheduled.get(id);
      if (endTime === undefined || now >= endTime + IDLE_PANNER_GRACE_SECONDS) {
        removePeerPanner(id);
        scheduled.delete(id);
        continue;
      }
      const peer = lookupPeer(lastPeers, id);
      applyPannerCoords(entry, peer, listenerPose);
    }
    if (peerPlaybackNodes.size > 0) {
      for (const id of peerPlaybackNodes.keys()) {
        if (peerPanners.has(id)) continue;
        if (hasPeersArg && !hasPeer(peers, id)) {
          removePeerPanner(id);
          scheduled.delete(id);
          continue;
        }
        const endTime = scheduled.get(id);
        if (endTime === undefined || now >= endTime + IDLE_PANNER_GRACE_SECONDS) {
          removePeerPanner(id);
          scheduled.delete(id);
        }
      }
    }
  }

  function resume() {
    if (!context) return;
    if (context.state === 'running') {
      setBlocked(false);
      return;
    }
    if (context.state === 'suspended') {
      void context
        .resume()
        .then(() => {
          if (context.state === 'running') setBlocked(false);
        })
        .catch(() => {});
    }
  }
  // Join is a user gesture, so listeners needn't enable their own microphone.
  resume();

  function setVolume(level) {
    const num = Number(level);
    if (Number.isFinite(num)) volume = Math.max(0, Math.min(1, num));
    applyGain();
    return volume;
  }

  async function listDevicesByKind(kind, defaultLabelKey, numberedLabelKey) {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((device) => device.kind === kind)
        .map((device, index) => ({
          deviceId: device.deviceId,
          label:
            device.label ||
            (device.deviceId === 'default'
              ? t(defaultLabelKey)
              : t(numberedLabelKey, { index: index + 1 })),
        }));
    } catch {
      return [];
    }
  }

  function listInputDevices() {
    return listDevicesByKind('audioinput', 'hud.defaultMic', 'hud.micNumbered');
  }

  function listOutputDevices() {
    return listDevicesByKind('audiooutput', 'hud.defaultSpeaker', 'hud.speakerNumbered');
  }

  function listVideoInputDevices() {
    return listDevicesByKind('videoinput', 'hud.defaultCamera', 'hud.cameraNumbered');
  }

  async function setOutputDevice(deviceId) {
    const result = await applyAudioOutputDevice(context, deviceId);
    selectedOutputDeviceId = result.deviceId;
    return result;
  }

  function sendMic(enabled) {
    if (connection?.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify({ type: 'mic', enabled }));
    }
  }

  function clearBackpressureRecoveryTimer() {
    if (backpressureRecoveryTimer !== null) {
      clearTimeout(backpressureRecoveryTimer);
      backpressureRecoveryTimer = null;
    }
  }

  function resetBackpressure({ notify = false } = {}) {
    clearBackpressureRecoveryTimer();
    dropTimestamps.length = 0;
    if (backpressureActive) {
      backpressureActive = false;
      if (notify) {
        onBackpressure?.({ degraded: false, droppedInWindow: 0, totalDropped });
      }
    }
  }

  function scheduleBackpressureRecovery() {
    clearBackpressureRecoveryTimer();
    backpressureRecoveryTimer = setTimeout(() => {
      backpressureRecoveryTimer = null;
      if (!backpressureActive) return;
      backpressureActive = false;
      dropTimestamps.length = 0;
      onBackpressure?.({ degraded: false, droppedInWindow: 0, totalDropped });
    }, backpressureRecoveryMs);
  }

  function recordBackpressureDrop(kind) {
    const ts = now();
    while (dropTimestamps.length > 0 && ts - dropTimestamps[0] > backpressureWindowMs) {
      dropTimestamps.shift();
    }
    dropTimestamps.push(ts);
    totalDropped += 1;
    if (backpressureActive) {
      scheduleBackpressureRecovery();
      return;
    }
    if (dropTimestamps.length >= backpressureThreshold) {
      backpressureActive = true;
      onBackpressure?.({
        degraded: true,
        droppedInWindow: dropTimestamps.length,
        totalDropped,
        kind,
      });
      scheduleBackpressureRecovery();
    }
  }

  function checkBackpressureRecovery() {
    if (!backpressureActive || dropTimestamps.length === 0) return;
    if (now() - dropTimestamps[dropTimestamps.length - 1] >= backpressureRecoveryMs) {
      resetBackpressure({ notify: true });
    }
  }

  function sendSpeakingNow(next) {
    clearTimeout(speakingTimer);
    speakingTimer = undefined;
    lastSpeakingSentAt = performance.now();
    if (connection?.readyState === WebSocket.OPEN) {
      if (connection.bufferedAmount < VOICE_BACKLOG) {
        connection.send(JSON.stringify({ type: 'speaking', speaking: next }));
        checkBackpressureRecovery();
      } else {
        recordBackpressureDrop('speaking');
      }
    }
  }

  function updateSpeaking(next) {
    if (speaking === next) return;
    speaking = next;
    onSpeaking?.(speaking);
    const elapsed = performance.now() - lastSpeakingSentAt;
    if (elapsed >= SPEAKING_THROTTLE_MS) {
      sendSpeakingNow(speaking);
    } else if (!speakingTimer) {
      speakingTimer = setTimeout(() => {
        speakingTimer = undefined;
        if (capture?.input && transmitting) sendSpeakingNow(speaking);
      }, SPEAKING_THROTTLE_MS - elapsed);
    }
  }

  function setMuted(next) {
    muted = Boolean(next);
    applyGain();
    if (muted) setBlocked(false);
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  function clearSpeaking() {
    clearTimeout(speakingTimer);
    speakingTimer = undefined;
    if (speaking) {
      speaking = false;
      onSpeaking?.(false);
    }
  }

  function resetMutedSpeech() {
    mutedSpeechFrames = 0;
  }

  function emitInputLevel(level) {
    const next =
      typeof level === 'number' && Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
    if (next === lastInputLevel) return;
    lastInputLevel = next;
    onInputLevel?.(next);
  }

  function teardownTestAttempt(attempt) {
    clearTimeout(testTimer);
    testTimer = undefined;
    if (attempt?.input) {
      attempt.input.disconnect();
      attempt.node?.disconnect();
      attempt.node?.port?.close();
      attempt.loopbackDelay?.disconnect();
      attempt.loopbackGain?.disconnect();
    }
    if (attempt?.stream) stopTracks(attempt.stream);
    emitInputLevel(0);
  }

  function stopTest(message = '', messageKey = null) {
    const attempt = testCapture;
    testCapture = undefined;
    teardownTestAttempt(attempt);
    if (attempt) {
      onTestStateChange?.('off', message, messageKey);
    }
  }

  function teardownCaptureAttempt(attempt) {
    clearSpeaking();
    emitInputLevel(0);
    if (attempt?.input) {
      attempt.input.disconnect();
      attempt.node.disconnect();
      attempt.node.port.close();
    }
    if (attempt?.stream) stopTracks(attempt.stream);
  }

  function setTransmitting(next) {
    const active = Boolean(next);
    if (transmitting === active) return;
    transmitting = active;
    onTransmitChange?.(transmitting);
  }

  function stop(message = '', messageKey = null, { notifyServer = true } = {}) {
    const attempt = capture;
    capture = undefined;
    pttActive = false;
    ptmActive = false;
    const wasTransmitting = transmitting;
    setTransmitting(false);
    resetMutedSpeech();
    resetBackpressure({ notify: true });
    teardownCaptureAttempt(attempt);
    if (wasTransmitting && notifyServer) sendMic(false);
    showMic('off', message, messageKey);
  }

  function stopMic(message = '', messageKey = null, options = {}) {
    if (capture) {
      stop(message, messageKey, options);
      return;
    }
    pttActive = false;
    ptmActive = false;
    setTransmitting(false);
    showMic('off', message, messageKey);
  }

  function enterPttStandby() {
    if (transmitting) {
      setTransmitting(false);
      clearSpeaking();
      sendMic(false);
    }
    resetMutedSpeech();
    showMic('standby');
  }

  function enterPtmHoldMute() {
    if (transmitting) {
      setTransmitting(false);
      clearSpeaking();
      sendMic(false);
    }
    resetMutedSpeech();
    showMic('hold-muted');
  }

  function beginTransmitting() {
    resetMutedSpeech();
    setTransmitting(true);
    sendMic(true);
    showMic('on');
  }

  async function restartActiveStream() {
    if (capture) {
      const wasPttActive = pttActive;
      const wasPtmActive = ptmActive;
      const wasTransmitting = transmitting;
      const wasPending = !capture.input;
      stop();
      pttActive = wasPttActive;
      ptmActive = wasPtmActive;
      await startCapture({ transmit: wasPending || wasTransmitting });
    } else if (testCapture) {
      stopTest();
      await startTest();
    }
  }

  async function openStream({
    echoCancellation = true,
    noiseSuppression = true,
    autoGainControl = true,
  } = {}) {
    const processingConstraints = {
      echoCancellation: Boolean(echoCancellation),
      noiseSuppression: Boolean(noiseSuppression),
      autoGainControl: Boolean(autoGainControl),
    };
    const openDefaultDevice = async () => {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: processingConstraints });
      } catch (error) {
        if (error?.name === 'OverconstrainedError') {
          return navigator.mediaDevices.getUserMedia({ audio: true });
        }
        throw error;
      }
    };
    if (!selectedDeviceId) return openDefaultDevice();
    const exactAudio = {
      ...processingConstraints,
      deviceId: { exact: selectedDeviceId },
    };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: exactAudio });
    } catch (error) {
      if (error?.name === 'OverconstrainedError' || error?.name === 'NotFoundError') {
        selectedDeviceId = '';
        return openDefaultDevice();
      }
      throw error;
    }
  }

  async function setupCapturePipeline({
    attempt,
    processing = audioProcessing,
    isCurrent,
    onTrackEnded,
    onMessage,
  }) {
    const stream = await openStream(processing);
    if (!isCurrent()) {
      stopTracks(stream);
      return null;
    }
    attempt.stream = stream;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (isCurrent()) onTrackEnded();
    });
    worklet ??= context.audioWorklet.addModule(captureUrl).catch((error) => {
      worklet = undefined;
      throw error;
    });
    await worklet;
    if (!isCurrent()) return null;
    const input = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'voice-capture');
    node.port.onmessage = ({ data }) => {
      if (!isCurrent()) return;
      onMessage(data);
    };
    input.connect(node).connect(context.destination); // The processor writes silence, not a local mic monitor.
    Object.assign(attempt, { input, node });
    return { stream, input, node };
  }

  async function startTest({ isFallback = false, previousDeviceId = '' } = {}) {
    if (!navigator.mediaDevices?.getUserMedia || !context?.audioWorklet) {
      onTestStateChange?.('off', t('voice.unsupported'), 'voice.unsupported');
      return false;
    }
    if (!isFallback) {
      if (capture) stop();
      if (testCapture) stopTest();
    }
    resume();
    const attempt = { isFallback };
    testCapture = attempt;
    if (!isFallback) {
      onTestStateChange?.('pending', '', null);
    }
    try {
      const pipeline = await setupCapturePipeline({
        attempt,
        processing: audioProcessing,
        isCurrent: () => testCapture === attempt,
        onTrackEnded: () => {
          if (attempt.isFallback) {
            stopTest(t('voice.disconnected'), 'voice.disconnected');
            return;
          }
          const disconnectedDeviceId = selectedDeviceId;
          selectedDeviceId = '';
          testCapture = undefined;
          teardownTestAttempt(attempt);
          void startTest({ isFallback: true, previousDeviceId: disconnectedDeviceId });
        },
        onMessage: (data) => {
          emitInputLevel(data?.level);
        },
      });
      if (!pipeline) return false;
      const loopbackGain = context.createGain();
      loopbackGain.gain.value = computeLoopbackGain();
      const loopbackDelay =
        typeof context.createDelay === 'function' ? context.createDelay(0.5) : null;
      if (loopbackDelay) {
        loopbackDelay.delayTime.value = LOOPBACK_DELAY_SECONDS;
        pipeline.input.connect(loopbackDelay).connect(loopbackGain).connect(context.destination);
      } else {
        pipeline.input.connect(loopbackGain).connect(context.destination);
      }
      Object.assign(attempt, { loopbackDelay, loopbackGain });
      clearTimeout(testTimer);
      testTimer = setTimeout(() => {
        if (testCapture === attempt) stopTest(t('hud.micTestTimedOut'), 'hud.micTestTimedOut');
      }, MAX_TEST_DURATION_MS);
      onTestStateChange?.('on', '', null);
      if (isFallback) {
        onMicFallback?.({ kind: 'test', previousDeviceId });
      }
      return true;
    } catch (error) {
      if (testCapture === attempt) {
        const key = resolveCaptureErrorKey(error, isFallback);
        stopTest(t(key), key);
      }
      return false;
    }
  }

  async function toggleTest() {
    if (testCapture) {
      stopTest();
      return false;
    }
    return startTest();
  }

  async function startCapture({ isFallback = false, previousDeviceId = '', transmit = true } = {}) {
    if (quietMode) {
      if (isFallback) {
        stop();
      } else {
        showMic('off');
      }
      return false;
    }
    if (!isFallback && testCapture) stopTest();
    if (!connection || connection.readyState !== WebSocket.OPEN) {
      if (isFallback) {
        stop(t('voice.disconnected'), 'voice.disconnected');
      } else {
        showMic('off', t('voice.unavailableReconnecting'), 'voice.unavailableReconnecting');
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !context?.audioWorklet) {
      if (isFallback) {
        stop(t('voice.disconnected'), 'voice.disconnected');
      } else {
        showMic('off', t('voice.unsupported'), 'voice.unsupported');
      }
      return;
    }
    resume();
    const attempt = { isFallback };
    capture = attempt;
    if (!isFallback && transmit) {
      showMic('pending');
    }
    try {
      const pipeline = await setupCapturePipeline({
        attempt,
        processing: audioProcessing,
        isCurrent: () => capture === attempt,
        onTrackEnded: () => {
          if (attempt.isFallback || !connection || connection.readyState !== WebSocket.OPEN) {
            stop(t('voice.disconnected'), 'voice.disconnected');
            return;
          }
          const disconnectedDeviceId = selectedDeviceId;
          const wasTransmitting = transmitting;
          selectedDeviceId = '';
          capture = undefined;
          teardownCaptureAttempt(attempt);
          void startCapture({
            isFallback: true,
            previousDeviceId: disconnectedDeviceId,
            transmit: wasTransmitting,
          });
        },
        onMessage: (data) => {
          if (ghostMode) {
            emitInputLevel(0);
            mutedSpeechFrames = 0;
            updateSpeaking(false);
            return;
          }
          if (!transmitting) {
            emitInputLevel(0);
            if (
              mode === 'ptt' &&
              !quietMode &&
              connection?.readyState === WebSocket.OPEN &&
              data?.speaking === true
            ) {
              mutedSpeechFrames++;
              if (mutedSpeechFrames >= MUTED_SPEECH_FRAMES) {
                const now = performance.now();
                if (now - lastMutedSpeechAt >= MUTED_SPEECH_COOLDOWN_MS) {
                  lastMutedSpeechAt = now;
                  onMutedSpeech?.({ mode });
                }
                mutedSpeechFrames = 0;
              }
            } else {
              mutedSpeechFrames = 0;
            }
            return;
          }
          if (typeof data?.level === 'number') {
            emitInputLevel(data.level);
          }
          const frame = data?.frame;
          if (frame && data?.speaking === true && connection?.readyState === WebSocket.OPEN) {
            if (connection.bufferedAmount < VOICE_BACKLOG) {
              connection.send(frame);
              checkBackpressureRecovery();
            } else {
              recordBackpressureDrop('frame');
            }
          }
          if (typeof data?.speaking === 'boolean') updateSpeaking(data.speaking);
        },
      });
      if (!pipeline) return;
      if (mode === 'ptt' && !pttActive) {
        enterPttStandby();
      } else if (mode === 'ptm' && ptmActive) {
        enterPtmHoldMute();
      } else {
        beginTransmitting();
      }
      if (isFallback) {
        onMicFallback?.({ kind: 'capture', previousDeviceId });
      }
    } catch (error) {
      if (capture === attempt) {
        const key = resolveCaptureErrorKey(error, isFallback);
        stop(t(key), key);
      }
    }
  }

  function disconnect(message = '', messageKey = null) {
    const wasCapturing = Boolean(capture);
    connection = null;
    resetBackpressure({ notify: false });
    scheduled.clear();
    clearPeerPanners();
    clearPeerIdCache();
    if (wasCapturing) stop(message, messageKey);
  }

  function rebind(nextConnection) {
    connection = nextConnection;
    resetBackpressure({ notify: false });
    scheduled.clear();
    clearPeerPanners();
    clearPeerIdCache();
  }

  async function toggle() {
    if (capture) {
      stop();
      return;
    }
    await startCapture();
  }

  function setMode(nextMode) {
    const normalized = nextMode === 'ptt' || nextMode === 'ptm' ? nextMode : 'toggle';
    if (mode === normalized) return mode;
    mode = normalized;
    pttActive = false;
    ptmActive = false;
    if (mode === 'toggle') {
      if (capture) stop();
      return mode;
    }
    if (mode === 'ptm') {
      if (capture?.input && !transmitting) {
        beginTransmitting();
      }
      return mode;
    }
    if (capture?.input) {
      enterPttStandby();
    }
    return mode;
  }

  function setPushToTalk(active) {
    const nextActive = Boolean(active);
    if (!nextActive) {
      pttActive = false;
      if (mode !== 'ptt' || !capture?.input) return;
      enterPttStandby();
      return;
    }
    if (mode !== 'ptt') return;
    if (quietMode) {
      pttActive = false;
      showMic('off');
      return false;
    }
    pttActive = true;
    if (!capture) {
      void startCapture();
      return;
    }
    if (capture.input && !transmitting) {
      beginTransmitting();
    }
  }

  function setPushToMute(active) {
    const nextActive = Boolean(active);
    if (!nextActive) {
      const wasActive = ptmActive;
      ptmActive = false;
      if (!wasActive || mode !== 'ptm' || !capture?.input) return;
      if (!quietMode && !transmitting) {
        beginTransmitting();
      }
      return;
    }
    if (mode !== 'ptm' || quietMode || !capture) return;
    ptmActive = true;
    if (capture.input) {
      enterPtmHoldMute();
    }
  }

  async function setInputDevice(deviceId) {
    const nextDeviceId = typeof deviceId === 'string' ? deviceId : '';
    if (nextDeviceId === selectedDeviceId) return;
    selectedDeviceId = nextDeviceId;
    await restartActiveStream();
  }

  async function setAudioProcessing(next = {}) {
    if (!next || typeof next !== 'object') return { ...audioProcessing };
    const updated = {
      echoCancellation:
        typeof next.echoCancellation === 'boolean'
          ? next.echoCancellation
          : audioProcessing.echoCancellation,
      noiseSuppression:
        typeof next.noiseSuppression === 'boolean'
          ? next.noiseSuppression
          : audioProcessing.noiseSuppression,
      autoGainControl:
        typeof next.autoGainControl === 'boolean'
          ? next.autoGainControl
          : audioProcessing.autoGainControl,
    };
    const changed =
      updated.echoCancellation !== audioProcessing.echoCancellation ||
      updated.noiseSuppression !== audioProcessing.noiseSuppression ||
      updated.autoGainControl !== audioProcessing.autoGainControl;
    if (!changed) return { ...audioProcessing };
    audioProcessing = updated;
    await restartActiveStream();
    return { ...audioProcessing };
  }

  function receive(data) {
    if (quietMode || ghostMode) return;
    if (!data || data.byteLength !== VOICE_HEADER_BYTES + VOICE_SAMPLES) return;
    if (context?.state !== 'running') {
      if (context && !muted) setBlocked(true);
      return;
    }
    if (blocked) setBlocked(false);
    const header = new Uint8Array(data, 0, VOICE_ID_BYTES);
    const id = resolvePeerId(header);
    if (mutedPeers.has(id) || blockedPeers.has(id)) return;
    const now = context.currentTime;
    const next = scheduled.get(id) ?? 0;
    const pannerEntry = getOrCreatePeerPanner(id);
    if (pannerEntry) {
      applyPannerCoords(pannerEntry, lookupPeer(lastPeers, id), listenerPose);
    }
    // Per-peer volume feeds the spatial panner, which feeds the shared voiceGain.
    const peerGain = getOrCreatePeerGainNode(id, pannerEntry?.node);
    const destination = peerGain ?? pannerEntry?.node ?? voiceGain ?? context.destination;

    const playbackNode = getOrCreatePeerPlaybackNode(id, destination);
    if (playbackNode) {
      if (data instanceof ArrayBuffer) {
        playbackNode.port.postMessage(data, [data]);
      } else {
        playbackNode.port.postMessage(data);
      }
      const at = next > now ? Math.min(next, now + MAX_QUEUE) : now + START_DELAY;
      scheduled.set(id, at + FRAME_SECONDS);
      return;
    }

    if (next - now > MAX_QUEUE) return;
    const at = next > now ? next : now + START_DELAY;
    const frame = new Uint8Array(data);
    const scale = frame[VOICE_ID_BYTES] / 255;
    const buffer = context.createBuffer(1, VOICE_SAMPLES, VOICE_RATE);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] = decodeSample(frame[VOICE_HEADER_BYTES + i]) * scale;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.start(at);
    scheduled.set(id, at + FRAME_SECONDS);
  }

  return {
    get permissionState() {
      return permissionStatus?.state ?? 'unknown';
    },
    get muted() {
      return muted;
    },
    toggleMute,
    isPeerMuted,
    setPeerMuted,
    togglePeerMuted,
    getPeerVolume,
    setPeerVolume,
    setPeerBlocked,
    setBlockedPeers,
    setQuietMode,
    setGhostMode,
    unlock: resume,
    toggle,
    stopMic,
    setMode,
    setPushToTalk,
    setPushToMute,
    receive,
    updateSpatial,
    get activePannerCount() {
      return peerPanners.size;
    },
    disconnect,
    rebind,
    setVolume,
    listInputDevices,
    setInputDevice,
    setAudioProcessing,
    get echoCancellation() {
      return audioProcessing.echoCancellation;
    },
    get noiseSuppression() {
      return audioProcessing.noiseSuppression;
    },
    get autoGainControl() {
      return audioProcessing.autoGainControl;
    },
    get audioProcessing() {
      return { ...audioProcessing };
    },
    listOutputDevices,
    listVideoInputDevices,
    setOutputDevice,
    startTest,
    stopTest,
    toggleTest,
    get testing() {
      return Boolean(testCapture);
    },
    get transmitting() {
      return transmitting;
    },
    get supportsOutputDevice() {
      return Boolean(context && supportsAudioOutputSelection(context));
    },
    get outputDeviceId() {
      return selectedOutputDeviceId;
    },
    get inputDeviceId() {
      return selectedDeviceId;
    },
    forget(id) {
      scheduled.delete(id);
      mutedPeers.delete(id);
      removePeerPanner(id);
      removePeerIdCacheEntry(id);
      peerGains.delete(id);
    },
    close() {
      closed = true;
      if (permissionStatus) {
        permissionStatus.onchange = null;
        permissionStatus = null;
      }
      connection = null;
      resetBackpressure({ notify: false });
      stopTest();
      stop();
      lastMutedSpeechAt = -Infinity;
      setBlocked(false);
      scheduled.clear();
      clearPeerPanners();
      clearPeerIdCache();
      listenerPose.x = 0;
      listenerPose.north = 0;
      listenerPose.floor = 0;
      listenerPose.yaw = 0;
      listenerSynced = false;
      mutedPeers.clear();
      blockedPeers.clear();
      for (const node of peerGainNodes.values()) {
        node.disconnect();
      }
      peerGainNodes.clear();
      peerGains.clear();
      quietMode = false;
      ghostMode = false;
      if (context) void context.close();
    },
  };
}
