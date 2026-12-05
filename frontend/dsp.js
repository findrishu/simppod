/**
 * SimpPod Web Audio DSP Engine — Studio Effects Rack
 * Signal Chain:
 * Source -> 10-Band Parametric EQ -> Bass Boost -> Stereo Delay
 *        -> Convolution Reverb -> 8D Stereo Pan -> Soft Clipper -> Analyser -> Out
 */

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];

export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [7, 6, 4.5, 2.5, 0.5, 0, 0, 0, 1, 1.5],
  vocal: [-2, -1.5, 0, 2, 4.5, 5, 4, 2, 0.5, -1],
  treble: [0, 0, 0, 0, 0.5, 1.5, 3.5, 5.5, 6.5, 7],
  club: [5, 4, 2, 0, 1, 2.5, 3, 2, 4, 4.5],
};

export class DspEngine {
  constructor(audioElement) {
    this.audio = audioElement;
    this.ctx = null;
    this.source = null;
    this.preampNode = null;
    this.filters = [];
    this.bassBoost = null;
    this.trebleTone = null;

    // Mid-Side Stereo Expander
    this.stereoSplitter = null;
    this.stereoMerger = null;
    this.midGain = null;
    this.sideGain = null;

    // Stereo Delay
    this.delayNode = null;
    this.delayFeedback = null;
    this.delayWet = null;

    // Convolution Reverb
    this.convolver = null;
    this.dryGain = null;
    this.wetGain = null;

    // 8D Stereo Pan + Soft Clipper
    this.panner = null;
    this.lfoOsc = null;
    this.lfoGain = null;
    this.compressor = null;
    this.analyser = null;

    this.state = this.loadState();
    this.activePreset = this.state.preset || "flat";
    this.energyHistory = [];
    this.lastBeatAt = 0;
    this.beatPulse = 0;
  }

  loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem("simppod_dsp_v2") || "null");
      if (saved) return saved;
    } catch {}
    return {
      eqEnabled: true,
      preset: "flat",
      gains: [...EQ_PRESETS.flat],
      preampDb: 0,
      bassDb: 0,
      trebleDb: 0,
      stereoWidth: 1.0,
      reverbEnabled: false,
      reverbRoom: "hall",
      reverbWet: 0.3,
      delayEnabled: false,
      delayTime: 0.28,
      delayFeedback: 0.32,
      delayWet: 0.2,
      spatial8d: false,
      spatialRate: 0.14,
      softClipper: true,
      speed: 1.0,
    };
  }

  saveState() {
    try {
      localStorage.setItem("simppod_dsp_v2", JSON.stringify(this.state));
    } catch {}
  }

  ensureGraph() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    // Mobile Safari creates AudioContexts suspended. Resume it during the same
    // user gesture that starts playback so the first track is audible.
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    this.source = this.ctx.createMediaElementSource(this.audio);

    // 0. Preamp Stage
    this.preampNode = this.ctx.createGain();
    this.preampNode.gain.value = Math.pow(10, (this.state.preampDb || 0) / 20);
    this.source.connect(this.preampNode);

    // 1. 10-Band Parametric EQ
    this.filters = EQ_FREQUENCIES.map((freq, idx) => {
      const filter = this.ctx.createBiquadFilter();
      filter.type = idx === 0 ? "lowshelf" : idx === EQ_FREQUENCIES.length - 1 ? "highshelf" : "peaking";
      filter.frequency.value = freq;
      filter.Q.value = 1.4;
      filter.gain.value = this.state.eqEnabled ? (this.state.gains[idx] || 0) : 0;
      return filter;
    });

    let prev = this.preampNode;
    for (const f of this.filters) {
      prev.connect(f);
      prev = f;
    }

    // 2. Bass & Treble Tone Stage
    this.bassBoost = this.ctx.createBiquadFilter();
    this.bassBoost.type = "lowshelf";
    this.bassBoost.frequency.value = 85;
    this.bassBoost.gain.value = this.state.bassDb || 0;
    prev.connect(this.bassBoost);

    this.trebleTone = this.ctx.createBiquadFilter();
    this.trebleTone.type = "highshelf";
    this.trebleTone.frequency.value = 8000;
    this.trebleTone.gain.value = this.state.trebleDb || 0;
    this.bassBoost.connect(this.trebleTone);

    // 2b. Mid-Side Stereo Expander (L' = L + w*(L-R), R' = R - w*(L-R))
    this.stereoSplitter = this.ctx.createChannelSplitter(2);
    this.stereoMerger = this.ctx.createChannelMerger(2);
    const widthAmt = ((this.state.stereoWidth ?? 1.0) - 1.0) * 0.35;
    this.midGain = this.ctx.createGain();
    this.midGain.gain.value = 1.0;
    this.sideGain = this.ctx.createGain();
    this.sideGain.gain.value = widthAmt;
    const invSide = this.ctx.createGain();
    invSide.gain.value = -1.0;

    this.trebleTone.connect(this.stereoSplitter);
    // Dry pass
    this.stereoSplitter.connect(this.stereoMerger, 0, 0);
    this.stereoSplitter.connect(this.stereoMerger, 1, 1);
    // Side injection (L - R)
    this.stereoSplitter.connect(this.sideGain, 0);
    this.stereoSplitter.connect(invSide, 1);
    invSide.connect(this.sideGain);
    const negSideToRight = this.ctx.createGain();
    negSideToRight.gain.value = -1.0;
    this.sideGain.connect(this.stereoMerger, 0, 0);
    this.sideGain.connect(negSideToRight);
    negSideToRight.connect(this.stereoMerger, 0, 1);

    // 3. Stereo Delay (Echo bus)
    this.delayNode = this.ctx.createDelay(1.5);
    this.delayFeedback = this.ctx.createGain();
    this.delayWet = this.ctx.createGain();
    this.delayNode.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    this.delayNode.connect(this.delayWet);

    const delayMixBus = this.ctx.createGain();
    this.stereoMerger.connect(delayMixBus);
    this.stereoMerger.connect(this.delayNode);
    this.delayWet.connect(delayMixBus);

    // 4. Convolution Reverb
    this.dryGain = this.ctx.createGain();
    this.wetGain = this.ctx.createGain();
    this.convolver = this.ctx.createConvolver();
    this.setReverbRoom(this.state.reverbRoom || "hall");

    const reverbMixBus = this.ctx.createGain();
    delayMixBus.connect(this.dryGain);
    delayMixBus.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.dryGain.connect(reverbMixBus);
    this.wetGain.connect(reverbMixBus);

    // 5. 8D Spatial Stereo Panner
    this.panner = this.ctx.createStereoPanner();
    this.lfoOsc = this.ctx.createOscillator();
    this.lfoOsc.type = "sine";
    this.lfoOsc.frequency.value = this.state.spatialRate || 0.14;
    this.lfoGain = this.ctx.createGain();
    this.lfoGain.gain.value = this.state.spatial8d ? 0.88 : 0;
    this.lfoOsc.connect(this.lfoGain);
    this.lfoGain.connect(this.panner.pan);
    this.lfoOsc.start();
    reverbMixBus.connect(this.panner);

    // 6. Soft Clipper / Limiter
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -4;
    this.compressor.knee.value = 8;
    this.compressor.ratio.value = 12;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.15;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.72;

    this.panner.connect(this.compressor);
    this.compressor.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.applyAll();
  }

  buildImpulse(seconds = 2.2, decay = 2.2) {
    if (!this.ctx) return null;
    const rate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const impulse = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  setReverbRoom(room) {
    this.state.reverbRoom = room;
    if (this.convolver) {
      const presets = {
        studio: [0.9, 3.2],
        plate: [1.5, 2.5],
        hall: [2.4, 2.0],
        cathedral: [4.0, 1.4],
      };
      const [dur, dec] = presets[room] || presets.hall;
      this.convolver.buffer = this.buildImpulse(dur, dec);
    }
    this.saveState();
  }

  applyScene(scene) {
    if (scene === "slowed-reverb") {
      this.state.speed = 0.84;
      this.state.reverbEnabled = true;
      this.state.reverbRoom = "hall";
      this.state.reverbWet = 0.42;
      this.state.bassDb = 3.5;
      this.state.delayEnabled = false;
      this.state.spatial8d = false;
    } else if (scene === "nightcore") {
      this.state.speed = 1.24;
      this.state.reverbEnabled = false;
      this.state.bassDb = 2;
      this.state.delayEnabled = false;
      this.state.spatial8d = false;
    } else if (scene === "8d-concert") {
      this.state.speed = 1.0;
      this.state.spatial8d = true;
      this.state.spatialRate = 0.16;
      this.state.stereoWidth = 1.45;
      this.state.reverbEnabled = true;
      this.state.reverbRoom = "hall";
      this.state.reverbWet = 0.28;
      this.state.delayEnabled = false;
    } else if (scene === "wide-stage") {
      this.state.speed = 1.0;
      this.state.preampDb = 2.0;
      this.state.bassDb = 5.0;
      this.state.trebleDb = 3.5;
      this.state.stereoWidth = 1.55;
      this.state.reverbEnabled = false;
      this.state.delayEnabled = false;
      this.state.spatial8d = false;
    } else if (scene === "studio-reset") {
      this.state.speed = 1.0;
      this.state.preampDb = 0;
      this.state.reverbEnabled = false;
      this.state.delayEnabled = false;
      this.state.spatial8d = false;
      this.state.bassDb = 0;
      this.state.trebleDb = 0;
      this.state.stereoWidth = 1.0;
      this.state.gains = [...EQ_PRESETS.flat];
    }
    this.setReverbRoom(this.state.reverbRoom);
    this.applyAll();
  }

  applyAll() {
    this.audio.playbackRate = this.state.speed || 1.0;
    if (!this.ctx) {
      this.saveState();
      return;
    }

    if (this.preampNode) {
      this.preampNode.gain.value = Math.pow(10, (this.state.preampDb || 0) / 20);
    }

    this.filters.forEach((f, idx) => {
      f.gain.value = this.state.eqEnabled ? (this.state.gains[idx] || 0) : 0;
    });

    if (this.bassBoost) {
      this.bassBoost.gain.value = this.state.bassDb || 0;
    }
    if (this.trebleTone) {
      this.trebleTone.gain.value = this.state.trebleDb || 0;
    }
    if (this.sideGain) {
      this.sideGain.gain.value = ((this.state.stereoWidth ?? 1.0) - 1.0) * 0.35;
    }

    if (this.delayNode && this.delayFeedback && this.delayWet) {
      this.delayNode.delayTime.value = this.state.delayTime || 0.28;
      this.delayFeedback.gain.value = this.state.delayEnabled ? (this.state.delayFeedback ?? 0.32) : 0;
      this.delayWet.gain.value = this.state.delayEnabled ? (this.state.delayWet ?? 0.2) : 0;
    }

    const wet = this.state.reverbEnabled ? (this.state.reverbWet ?? 0.3) : 0;
    if (this.dryGain && this.wetGain) {
      this.dryGain.gain.value = 1 - wet * 0.42;
      this.wetGain.gain.value = wet;
    }

    if (this.lfoOsc && this.lfoGain) {
      this.lfoOsc.frequency.value = this.state.spatialRate || 0.14;
      this.lfoGain.gain.value = this.state.spatial8d ? 0.88 : 0;
      if (!this.state.spatial8d && this.panner) this.panner.pan.value = 0;
    }

    if (this.compressor) {
      this.compressor.ratio.value = this.state.softClipper ? 12 : 1;
    }

    this.saveState();
  }

  setBandGain(idx, db) {
    this.state.gains[idx] = Math.max(-15, Math.min(15, Number(db)));
    this.state.preset = "custom";
    this.applyAll();
  }

  applyPreset(name) {
    if (!EQ_PRESETS[name]) return;
    this.state.preset = name;
    this.state.gains = [...EQ_PRESETS[name]];
    this.applyAll();
  }

  getFrequencyData() {
    if (!this.analyser) return null;
    const arr = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(arr);
    return arr;
  }

  detectBeat() {
    const data = this.getFrequencyData();
    const now = performance.now();
    let maxVal = 0;
    if (data && data.length) {
      for (let i = 0; i < data.length; i++) {
        if (data[i] > maxVal) maxVal = data[i];
      }
    }

    // Same-origin / CORS streams give live FFT bins; fallback gently if an external stream is CORS-muted
    if (!data || !data.length || maxVal === 0) {
      if (this.audio && !this.audio.paused) {
        const phase = ((now / 510) % 1);
        const kick = Math.pow(Math.max(0, 1 - phase * 2.2), 2);
        const isBeat = phase < 0.08 && now - this.lastBeatAt > 420;
        if (isBeat) this.lastBeatAt = now;
        this.beatPulse = Math.max(this.beatPulse * 0.86, kick * 0.85);
        return { isBeat, pulse: this.beatPulse, bass: kick * 0.65, energy: 0.35 + kick * 0.35 };
      }
      this.beatPulse *= 0.85;
      return { isBeat: false, pulse: this.beatPulse, bass: 0, energy: 0 };
    }

    let bassSum = 0;
    const bassBins = Math.min(4, data.length);
    for (let i = 0; i < bassBins; i++) bassSum += data[i];
    const bass = bassSum / (bassBins * 255);

    let fullSum = 0;
    const specBins = Math.min(28, data.length);
    for (let i = 0; i < specBins; i++) fullSum += data[i];
    const energy = fullSum / (specBins * 255);

    this.energyHistory.push(bass);
    if (this.energyHistory.length > 36) this.energyHistory.shift();
    const avg = this.energyHistory.reduce((a, b) => a + b, 0) / this.energyHistory.length;

    let isBeat = false;
    if (bass > 0.14 && bass > avg * 1.12 && now - this.lastBeatAt > 200) {
      isBeat = true;
      this.lastBeatAt = now;
      this.beatPulse = 1.0;
    } else {
      const liveEnvelope = Math.min(1, bass * 1.65 + energy * 0.45);
      this.beatPulse = Math.max(this.beatPulse * 0.86, liveEnvelope);
    }
    return { isBeat, pulse: this.beatPulse, bass, energy };
  }
}
