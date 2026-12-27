import { decodeSample, encodeSample, VOICE_RATE, VOICE_SAMPLES } from '../shared/voice.js';

const SPEECH_THRESHOLD = 0.015;
const RELEASE_FRAMES = 8; // 8 * 40 ms = 320 ms hold before clearing speaking state.
const FADE_OUT_SAMPLES = Math.min(VOICE_SAMPLES, Math.round((VOICE_RATE * 10) / 1_000)); // 10 ms tail fade-out.

class VoiceCapture extends AudioWorkletProcessor {
  frame = new Uint8Array(VOICE_SAMPLES);
  preRoll = new Uint8Array(VOICE_SAMPLES);
  hasPreRoll = false;
  preRollLevel = 0;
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
        const wasSpeaking = this.speaking;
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
        this.offset = 0;
        if (!this.speaking) {
          const previous = this.preRoll;
          this.preRoll = this.frame;
          this.frame = previous;
          this.hasPreRoll = true;
          this.preRollLevel = level;
          this.port.postMessage({ frame: null, speaking: false, level });
          continue;
        }
        if (!wasSpeaking && this.hasPreRoll) {
          const preRollBuffer = this.preRoll.buffer;
          this.port.postMessage(
            { frame: preRollBuffer, speaking: true, level: this.preRollLevel },
            [preRollBuffer],
          );
          this.preRoll = new Uint8Array(VOICE_SAMPLES);
          this.hasPreRoll = false;
        }
        if (this.silentFrames === RELEASE_FRAMES - 1 && FADE_OUT_SAMPLES > 1) {
          const fadeStart = VOICE_SAMPLES - FADE_OUT_SAMPLES;
          for (let i = 0; i < FADE_OUT_SAMPLES; i++) {
            const idx = fadeStart + i;
            const gain = (FADE_OUT_SAMPLES - 1 - i) / (FADE_OUT_SAMPLES - 1);
            this.frame[idx] = encodeSample(decodeSample(this.frame[idx]) * gain);
          }
        }
        this.port.postMessage({ frame: this.frame.buffer, speaking: true, level }, [
          this.frame.buffer,
        ]);
        this.frame = new Uint8Array(VOICE_SAMPLES);
      }
    }
    return true;
  }
}

registerProcessor('voice-capture', VoiceCapture);
