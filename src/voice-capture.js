import { encodeSample, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';

class VoiceCapture extends AudioWorkletProcessor {
  frame = new Uint8Array(VOICE_SAMPLES);
  offset = 0;
  phase = 0;
  sum = 0;
  count = 0;

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (const sample of channel) {
      this.sum += sample;
      this.count++;
      this.phase += VOICE_RATE;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.frame[this.offset++] = encodeSample(this.sum / this.count);
      this.sum = this.count = 0;
      if (this.offset === VOICE_SAMPLES) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Uint8Array(VOICE_SAMPLES);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('voice-capture', VoiceCapture);
