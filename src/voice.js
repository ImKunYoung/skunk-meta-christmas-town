import captureUrl from './voice-capture.js?worker&url';
import { t } from './i18n.js';
import { decodeSample, VOICE_BACKLOG, VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';

const decoder = new TextDecoder();
const FRAME_SECONDS = VOICE_SAMPLES / VOICE_RATE;
const START_DELAY = 0.06;
const MAX_QUEUE = 0.12;
const SPEECH_RMS_THRESHOLD = 0.015;
const SPEAKING_HOLD_MS = 400;

function stopTracks(stream) {
  for (const track of stream.getTracks()) track.stop();
}

export function createVoice(connection, showMic, onSpeaking = () => {}) {
  const context = typeof AudioContext === 'function' ? new AudioContext() : null;
  const voiceGain = context ? context.createGain() : null;
  const scheduled = new Map();
  const mutedPeers = new Set();
  const speakingTimers = new Map();
  let volume = 1;
  let selectedDeviceId = '';
  let capture;
  let worklet;

  if (voiceGain) {
    voiceGain.gain.value = volume;
    voiceGain.connect(context.destination);
  }

  function clearSpeaking(id) {
    const timer = speakingTimers.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    speakingTimers.delete(id);
    onSpeaking(id, false);
  }

  function clearAllSpeaking() {
    for (const timer of speakingTimers.values()) clearTimeout(timer);
    speakingTimers.clear();
  }

  function markSpeaking(id) {
    const existing = speakingTimers.get(id);
    if (existing !== undefined) clearTimeout(existing);
    else onSpeaking(id, true);
    speakingTimers.set(id, setTimeout(() => {
      speakingTimers.delete(id);
      onSpeaking(id, false);
    }, SPEAKING_HOLD_MS));
  }

  function setMuted(id, muted) {
    if (muted) {
      mutedPeers.add(id);
      clearSpeaking(id);
    } else {
      mutedPeers.delete(id);
    }
    return mutedPeers.has(id);
  }

  function toggleMute(id) {
    return setMuted(id, !mutedPeers.has(id));
  }

  function resume() {
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  }
  // Join is a user gesture, so listeners needn't enable their own microphone.
  resume();

  function setVolume(level) {
    const num = Number(level);
    if (Number.isFinite(num)) volume = Math.max(0, Math.min(1, num));
    if (voiceGain) voiceGain.gain.value = volume;
    return volume;
  }

  async function listInputDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter(device => device.kind === 'audioinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || (device.deviceId === 'default' ? 'Default microphone' : `Microphone ${index + 1}`),
        }));
    } catch {
      return [];
    }
  }

  function sendMic(enabled) {
    if (connection.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify({ type: 'mic', enabled }));
    }
  }

  function stop(message = '') {
    const attempt = capture;
    capture = undefined;
    if (attempt?.input) {
      attempt.input.disconnect();
      attempt.node.disconnect();
      attempt.node.port.close();
      sendMic(false);
    }
    if (attempt?.stream) stopTracks(attempt.stream);
    showMic('off', message);
  }

  async function openStream() {
    if (!selectedDeviceId) return navigator.mediaDevices.getUserMedia({ audio: true });
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: selectedDeviceId } },
      });
    } catch (error) {
      if (error?.name === 'OverconstrainedError' || error?.name === 'NotFoundError') {
        selectedDeviceId = '';
        return navigator.mediaDevices.getUserMedia({ audio: true });
      }
      throw error;
    }
  }

  async function startCapture() {
    if (!navigator.mediaDevices?.getUserMedia || !context?.audioWorklet) {
      showMic('off', t('voice.unsupported'), 'voice.unsupported');
      return;
    }
    resume();
    const attempt = {};
    capture = attempt;
    showMic('pending');
    try {
      const stream = await openStream();
      if (capture !== attempt) {
        stopTracks(stream);
        return;
      }
      attempt.stream = stream;
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (capture === attempt) stop(t('voice.disconnected'));
      });
      worklet ??= context.audioWorklet.addModule(captureUrl).catch(error => {
        worklet = undefined;
        throw error;
      });
      await worklet;
      if (capture !== attempt) return;
      const input = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'voice-capture');
      node.port.onmessage = ({ data }) => {
        if (capture === attempt && connection.readyState === WebSocket.OPEN && connection.bufferedAmount < VOICE_BACKLOG) {
          connection.send(data);
        }
      };
      input.connect(node).connect(context.destination); // The processor writes silence, not a local mic monitor.
      Object.assign(attempt, { input, node });
      sendMic(true);
      showMic('on');
    } catch (error) {
      if (capture === attempt) stop(error.name === 'NotAllowedError' ? t('voice.denied') : t('voice.failed'));
    }
  }

  async function toggle() {
    if (capture) {
      stop();
      return;
    }
    await startCapture();
  }

  async function setInputDevice(deviceId) {
    const nextDeviceId = typeof deviceId === 'string' ? deviceId : '';
    if (nextDeviceId === selectedDeviceId) return;
    selectedDeviceId = nextDeviceId;
    if (capture) {
      stop();
      await startCapture();
    }
  }

  function receive(data) {
    if (context?.state !== 'running' || data.byteLength !== VOICE_HEADER_BYTES + VOICE_SAMPLES) return;
    const frame = new Uint8Array(data);
    const id = decoder.decode(frame.subarray(0, VOICE_ID_BYTES));
    if (mutedPeers.has(id)) return;
    const scale = frame[VOICE_ID_BYTES] / 255;
    if (!scale) return;
    const now = context.currentTime;
    const next = scheduled.get(id) ?? 0;
    if (next - now > MAX_QUEUE) return;
    const at = next > now ? next : now + START_DELAY;
    const buffer = context.createBuffer(1, VOICE_SAMPLES, VOICE_RATE);
    const samples = buffer.getChannelData(0);
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i++) {
      const sample = decodeSample(frame[VOICE_HEADER_BYTES + i]);
      sumSquares += sample * sample;
      samples[i] = sample * scale;
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    if (rms >= SPEECH_RMS_THRESHOLD) markSpeaking(id);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(voiceGain ?? context.destination);
    source.start(at);
    scheduled.set(id, at + FRAME_SECONDS);
  }

  return {
    toggle,
    receive,
    isMuted: id => mutedPeers.has(id),
    setMuted,
    toggleMute,
    clearSpeaking,
    setVolume,
    listInputDevices,
    setInputDevice,
    get volume() { return volume; },
    get inputDeviceId() { return selectedDeviceId; },
    forget(id) {
      scheduled.delete(id);
      mutedPeers.delete(id);
      clearSpeaking(id);
    },
    close() {
      clearAllSpeaking();
      mutedPeers.clear();
      scheduled.clear();
      stop();
      if (context) void context.close();
    },
  };
}
