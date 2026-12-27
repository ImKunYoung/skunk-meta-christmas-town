import {
  decodeSample,
  VOICE_HEADER_BYTES,
  VOICE_ID_BYTES,
  VOICE_RATE,
  VOICE_SAMPLES,
} from '../shared/voice.js';

const FRAME_BYTES = VOICE_HEADER_BYTES + VOICE_SAMPLES;
const START_DELAY_SECONDS = 0.06;
const MAX_QUEUE_SECONDS = 0.12;
const PREBUFFER_SAMPLES = Math.round(VOICE_RATE * START_DELAY_SECONDS); // 480 samples (60 ms)
const MAX_QUEUE_SAMPLES = Math.round(VOICE_RATE * MAX_QUEUE_SECONDS); // 960 samples (120 ms)
const RING_CAPACITY = 1_024; // Power of two >= MAX_QUEUE_SAMPLES.
const RING_MASK = RING_CAPACITY - 1;

const MULAW_TABLE = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  MULAW_TABLE[i] = decodeSample(i);
}

class VoicePlayback extends AudioWorkletProcessor {
  ring = new Float32Array(RING_CAPACITY);
  readPos = 0;
  writePos = 0;
  buffered = 0;
  phase = 0;
  playing = false;
  stopped = false;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === null) {
        this.stopped = true;
        this.buffered = 0;
        this.readPos = 0;
        this.writePos = 0;
        this.phase = 0;
        this.playing = false;
        return;
      }
      if (!(data instanceof ArrayBuffer) || data.byteLength !== FRAME_BYTES) return;
      if (this.buffered + VOICE_SAMPLES > MAX_QUEUE_SAMPLES) return;
      const frame = new Uint8Array(data);
      const scale = frame[VOICE_ID_BYTES] / 255;
      const ring = this.ring;
      let writePos = this.writePos;
      for (let i = 0; i < VOICE_SAMPLES; i++) {
        ring[writePos] = MULAW_TABLE[frame[VOICE_HEADER_BYTES + i]] * scale;
        writePos = (writePos + 1) & RING_MASK;
      }
      this.writePos = writePos;
      this.buffered += VOICE_SAMPLES;
    };
  }

  process(_inputs, outputs) {
    if (this.stopped) return false;
    const outputGroup = outputs[0];
    const output = outputGroup?.[0];
    if (!output) return true;

    const length = output.length;
    if (!this.playing) {
      if (this.buffered < PREBUFFER_SAMPLES) {
        output.fill(0);
        for (let ch = 1; ch < outputGroup.length; ch++) {
          outputGroup[ch].fill(0);
        }
        return true;
      }
      this.playing = true;
    }

    const ring = this.ring;
    const step = VOICE_RATE / sampleRate;
    let readPos = this.readPos;
    let buffered = this.buffered;
    let phase = this.phase;

    for (let i = 0; i < length; i++) {
      if (buffered === 0) {
        this.playing = false;
        phase = 0;
        output.fill(0, i);
        break;
      }
      const s0 = ring[readPos];
      const s1 = buffered > 1 ? ring[(readPos + 1) & RING_MASK] : 0;
      output[i] = s0 + (s1 - s0) * phase;
      phase += step;
      while (phase >= 1 && buffered > 0) {
        phase -= 1;
        readPos = (readPos + 1) & RING_MASK;
        buffered--;
      }
      if (buffered === 0) {
        this.playing = false;
        phase = 0;
      }
    }

    this.readPos = readPos;
    this.buffered = buffered;
    this.phase = phase;

    for (let ch = 1; ch < outputGroup.length; ch++) {
      outputGroup[ch].set(output);
    }
    return true;
  }
}

registerProcessor('voice-playback', VoicePlayback);
