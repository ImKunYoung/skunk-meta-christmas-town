import { encodeSample, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';

const SPEECH_THRESHOLD = 0.015;
const RELEASE_FRAMES = 8; // 8 * 40 ms = 320 ms hold before clearing speaking state.

class VoiceCapture extends AudioWorkletProcessor {
  frame = new Uint8Array(VOICE_SAMPLES);
  offset = 0;
  phase = 0;
  sum = 0;
  count = 0;
  energySum = 0;
  speaking = false;
  silentFrames = 0;

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (const sample of channel) {
      this.sum += sample;
      this.count++;
      this.phase += VOICE_RATE;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const value = this.sum / this.count;
      this.energySum += value * value;
      this.frame[this.offset++] = encodeSample(value);
      this.sum = this.count = 0;
      if (this.offset === VOICE_SAMPLES) {
        const rms = Math.sqrt(this.energySum / VOICE_SAMPLES);
        const level = rms > 0 ? Math.max(0, Math.min(1, Math.sqrt(rms / 0.25))) : 0;
        this.energySum = 0;
        if (rms >= SPEECH_THRESHOLD) {
          this.silentFrames = 0;
          this.speaking = true;
        } else if (this.speaking) {
          this.silentFrames++;
          if (this.silentFrames >= RELEASE_FRAMES) {
            this.speaking = false;
            this.silentFrames = 0;
          }
        }
        this.port.postMessage({ frame: this.frame.buffer, speaking: this.speaking, level }, [
          this.frame.buffer,
        ]);
        this.frame = new Uint8Array(VOICE_SAMPLES);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('voice-capture', VoiceCapture);
