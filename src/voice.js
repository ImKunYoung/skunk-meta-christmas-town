import captureUrl from './voice-capture.js?worker&url';
import { decodeSample, VOICE_BACKLOG, VOICE_HEADER_BYTES, VOICE_ID_BYTES, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';

const decoder = new TextDecoder();
const FRAME_SECONDS = VOICE_SAMPLES / VOICE_RATE;
const START_DELAY = 0.06;
const MAX_QUEUE = 0.12;

function stopTracks(stream) {
  for (const track of stream.getTracks()) track.stop();
}

export function createVoice(initialConnection, showMic) {
  let connection = initialConnection;
  const context = typeof AudioContext === 'function' ? new AudioContext() : null;
  const scheduled = new Map();
  let capture;
  let worklet;

  function resume() {
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  }
  // Join is a user gesture, so listeners needn't enable their own microphone.
  resume();

  function sendMic(enabled) {
    if (connection?.readyState === WebSocket.OPEN) {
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

  async function toggle() {
    if (capture) {
      stop();
      return;
    }
    if (!connection || connection.readyState !== WebSocket.OPEN) {
      showMic('off', 'Microphone unavailable while reconnecting.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !context?.audioWorklet) {
      showMic('off', 'Microphone needs a supported browser on HTTPS or loopback.');
      return;
    }
    resume();
    const attempt = {};
    capture = attempt;
    showMic('pending');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture !== attempt) {
        stopTracks(stream);
        return;
      }
      attempt.stream = stream;
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (capture === attempt) stop('Microphone disconnected.');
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
        if (capture === attempt && connection?.readyState === WebSocket.OPEN && connection.bufferedAmount < VOICE_BACKLOG) {
          connection.send(data);
        }
      };
      input.connect(node).connect(context.destination); // The processor writes silence, not a local mic monitor.
      Object.assign(attempt, { input, node });
      sendMic(true);
      showMic('on');
    } catch (error) {
      if (capture === attempt) stop(error.name === 'NotAllowedError' ? 'Microphone permission denied.' : 'Could not start the microphone.');
    }
  }

  function disconnect(message = '') {
    const wasCapturing = Boolean(capture);
    connection = null;
    scheduled.clear();
    if (wasCapturing) stop(message);
  }

  function rebind(nextConnection) {
    connection = nextConnection;
    scheduled.clear();
  }

  function receive(data) {
    if (context?.state !== 'running' || data.byteLength !== VOICE_HEADER_BYTES + VOICE_SAMPLES) return;
    const frame = new Uint8Array(data);
    const id = decoder.decode(frame.subarray(0, VOICE_ID_BYTES));
    const now = context.currentTime;
    const next = scheduled.get(id) ?? 0;
    if (next - now > MAX_QUEUE) return;
    const at = next > now ? next : now + START_DELAY;
    const scale = frame[VOICE_ID_BYTES] / 255;
    const buffer = context.createBuffer(1, VOICE_SAMPLES, VOICE_RATE);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = decodeSample(frame[VOICE_HEADER_BYTES + i]) * scale;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(at);
    scheduled.set(id, at + FRAME_SECONDS);
  }

  return {
    toggle,
    receive,
    disconnect,
    rebind,
    forget: id => scheduled.delete(id),
    close() {
      connection = null;
      stop();
      scheduled.clear();
      if (context) void context.close();
    },
  };
}
