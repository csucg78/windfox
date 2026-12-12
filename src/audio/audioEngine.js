/**
 * Shared single-AudioContext engine for Airwolf:
 * - Lazy binary sample prefetch cache
 * - Master / Cockpit / Avionics / SFX / Lair / External Hover bus topology
 * - Shared procedural brown & pink noise buffers
 * - Proper suspend()/resume()/dispose() lifecycle (no direct AudioContext leaks)
 * - Electronic UI typing chirp routed on the same single AudioContext
 */

export const MASTER_NOMINAL_GAIN = 0.78;

function createNoiseBuffers(ctx) {
  const durationSec = 4;
  const length = Math.floor(ctx.sampleRate * durationSec);

  const brownBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const brownData = brownBuffer.getChannelData(0);
  let lastOut = 0;
  let maxBrown = 1e-6;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    lastOut = (lastOut + 0.025 * white) / 1.025;
    brownData[i] = lastOut;
    const absVal = Math.abs(lastOut);
    if (absVal > maxBrown) maxBrown = absVal;
  }
  const crossSamples = Math.min(2048, Math.floor(length * 0.05));
  for (let i = 0; i < crossSamples; i++) {
    const t = i / crossSamples;
    brownData[i] = brownData[i] * t + brownData[length - crossSamples + i] * (1 - t);
  }
  const brownScale = 0.85 / maxBrown;
  for (let i = 0; i < length; i++) {
    brownData[i] *= brownScale;
  }

  const pinkBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const pinkData = pinkBuffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let maxPink = 1e-6;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    pinkData[i] = pink;
    const absVal = Math.abs(pink);
    if (absVal > maxPink) maxPink = absVal;
  }
  for (let i = 0; i < crossSamples; i++) {
    const t = i / crossSamples;
    pinkData[i] = pinkData[i] * t + pinkData[length - crossSamples + i] * (1 - t);
  }
  const pinkScale = 0.85 / maxPink;
  for (let i = 0; i < length; i++) {
    pinkData[i] *= pinkScale;
  }

  return { brownBuffer, pinkBuffer };
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.interiorActive = false;
    this.flightActive = false;
    this.buses = null;
    this.noiseBuffers = null;

    this._bytesCache = new Map();
    this._decodedCache = new Map();
    this._onInitCallbacks = [];
    this._onFlightActiveCallbacks = [];
    this._flightNotified = false;
    this._lastTypeTime = 0;
  }

  onGraphBuilt(fn) {
    this._onInitCallbacks.push(fn);
  }

  onFlightActivated(fn) {
    this._onFlightActiveCallbacks.push(fn);
    if (this.ready && this.flightActive && this._flightNotified) {
      fn(this.ctx, this.buses, this.noiseBuffers);
    }
  }

  fetchBytes(url) {
    let promise = this._bytesCache.get(url);
    if (!promise) {
      if (typeof fetch !== 'function') {
        promise = Promise.resolve(null);
      } else {
        promise = fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .catch(() => null);
      }
      this._bytesCache.set(url, promise);
    }
    return promise;
  }

  /**
   * Fetches and decodes an audio URL once per AudioContext, caching the decoded
   * AudioBuffer and evicting raw compressed bytes immediately after decode.
   */
  decodeSample(url, targetCtx = this.ctx) {
    if (!targetCtx) return Promise.resolve(null);
    let cached = this._decodedCache.get(url);
    if (cached && cached.ctx === targetCtx) {
      return cached.promise;
    }
    const promise = this.fetchBytes(url)
      .then((buf) => {
        if (!buf || this.ctx !== targetCtx) return null;
        this._bytesCache.delete(url);
        return targetCtx.decodeAudioData(buf);
      })
      .catch(() => null);
    this._decodedCache.set(url, { ctx: targetCtx, promise });
    return promise;
  }

  /**
   * Plays a decoded AudioBuffer as a self-disconnecting one-shot on the target bus.
   */
  playOneShot(buffer, { gainPeak = 0.75, playbackRate = 1.0, bus = null, fadeIn = 0 } = {}) {
    if (!buffer || !this.isRunning || this.muted) return null;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;
    const gain = ctx.createGain();
    if (fadeIn > 0) {
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + fadeIn);
    } else {
      gain.gain.value = gainPeak;
    }
    src.connect(gain);
    gain.connect(bus || this.buses.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected
      }
    };
    src.start(now);
    return { src, gain, startTime: now };
  }

  get isRunning() {
    return Boolean(this.ready && this.ctx && this.buses && this.ctx.state === 'running');
  }

  ensureContext() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this._buildCoreBuses();
      }
      if (this.ctx.state === 'suspended') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      this.applyMasterGains();
      return true;
    } catch {
      return false;
    }
  }

  _buildCoreBuses() {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.noiseBuffers = createNoiseBuffers(ctx);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.15;
    compressor.connect(ctx.destination);

    // Master flight gate (0 on menu so UI typing chirps can share this AudioContext silently)
    const flightMasterGain = ctx.createGain();
    flightMasterGain.gain.setValueAtTime(this.flightActive ? 1.0 : 0.0, now);
    flightMasterGain.connect(compressor);

    const cabinSum = ctx.createGain();
    cabinSum.gain.value = 1.0;

    const cabinLowShelf = ctx.createBiquadFilter();
    cabinLowShelf.type = 'lowshelf';
    cabinLowShelf.frequency.value = 130;
    cabinLowShelf.gain.value = 3.5;

    const cabinAirLPF = ctx.createBiquadFilter();
    cabinAirLPF.type = 'lowpass';
    cabinAirLPF.frequency.value = 5200;
    cabinAirLPF.Q.value = 0.7;

    const interiorGain = ctx.createGain();
    interiorGain.gain.setValueAtTime(0, now);

    const avionicsBus = ctx.createGain();
    avionicsBus.gain.value = 1.0;

    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 1.0;

    const sfxGain = ctx.createGain();
    sfxGain.gain.setValueAtTime(this.muted ? 0 : 0.85, now);

    const uiBus = ctx.createGain();
    uiBus.gain.setValueAtTime(this.muted ? 0 : 1.0, now);

    const lairAmbienceGain = ctx.createGain();
    lairAmbienceGain.gain.setValueAtTime(0, now);

    const externalHoverGain = ctx.createGain();
    externalHoverGain.gain.setValueAtTime(0, now);

    cabinSum.connect(cabinLowShelf);
    cabinLowShelf.connect(cabinAirLPF);
    avionicsBus.connect(cabinAirLPF);
    cabinAirLPF.connect(interiorGain);
    interiorGain.connect(flightMasterGain);

    lairAmbienceGain.connect(flightMasterGain);

    sfxBus.connect(sfxGain);
    sfxGain.connect(compressor);

    uiBus.connect(compressor);

    this.buses = {
      compressor,
      flightMasterGain,
      cabinSum,
      cabinLowShelf,
      cabinAirLPF,
      interiorGain,
      avionicsBus,
      sfxBus,
      sfxGain,
      uiBus,
      lairAmbienceGain,
      externalHoverGain,
    };

    this.ready = true;
    for (let i = 0; i < this._onInitCallbacks.length; i++) {
      this._onInitCallbacks[i](ctx, this.buses, this.noiseBuffers);
    }
    if (this.flightActive && !this._flightNotified) {
      this._flightNotified = true;
      for (let i = 0; i < this._onFlightActiveCallbacks.length; i++) {
        this._onFlightActiveCallbacks[i](ctx, this.buses, this.noiseBuffers);
      }
    }
  }

  applyMasterGains() {
    if (!this.ctx || !this.buses) return;
    const now = this.ctx.currentTime;
    const flightTarget = this.flightActive && !this.muted ? 1.0 : 0.0;
    const interiorTarget =
      this.flightActive && this.interiorActive && !this.muted ? MASTER_NOMINAL_GAIN : 0;
    const sfxTarget = this.muted ? 0 : 0.85;
    const uiTarget = this.muted ? 0 : 1.0;

    this.buses.flightMasterGain.gain.setTargetAtTime(flightTarget, now, 0.04);
    this.buses.interiorGain.gain.setTargetAtTime(interiorTarget, now, 0.06);
    this.buses.sfxGain.gain.setTargetAtTime(sfxTarget, now, 0.03);
    this.buses.uiBus.gain.setTargetAtTime(uiTarget, now, 0.02);

    if (this.muted || !this.flightActive) {
      this.buses.lairAmbienceGain.gain.setTargetAtTime(0, now, 0.06);
    }
    if (this.muted || !this.flightActive || this.interiorActive) {
      this.buses.externalHoverGain.gain.setTargetAtTime(0, now, 0.07);
    }
  }

  setFlightActive(active) {
    this.flightActive = Boolean(active);
    if (this.flightActive && this.ready && !this._flightNotified) {
      this._flightNotified = true;
      for (let i = 0; i < this._onFlightActiveCallbacks.length; i++) {
        this._onFlightActiveCallbacks[i](this.ctx, this.buses, this.noiseBuffers);
      }
    }
    this.applyMasterGains();
  }

  setInteriorActive(active) {
    this.interiorActive = Boolean(active);
    this.applyMasterGains();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.muted && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.applyMasterGains();
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freq, startTime, duration, gainPeak, type = 'sine', endFreq = null, targetBus = null) {
    if (!this.ctx || !this.buses) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), startTime);
    if (endFreq !== null && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }

    const attack = Math.min(0.005, duration * 0.25);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(gainPeak, startTime + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(env);
    env.connect(targetBus || this.buses.avionicsBus);

    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };

    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  /**
   * 1980s electronic terminal character chirp on the shared single AudioContext.
   */
  playTypingChar(char = 'a', volume = 0.08) {
    if (this.muted) return;
    if (char && /\s/.test(char)) return;
    if (!this.ctx) {
      if (!this.ensureContext()) return;
    }
    if (!this.ctx || !this.buses) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
      return;
    }
    if (this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this._lastTypeTime < 0.042 && now >= this._lastTypeTime) {
      return;
    }
    this._lastTypeTime = now;

    const steps = [6375, 7260, 8330, 9560, 5512];
    const stepDur = 0.0062;
    const totalDur = steps.length * stepDur;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'square';
    for (let i = 0; i < steps.length; i++) {
      osc.frequency.setValueAtTime(steps[i], now + i * stepDur);
    }

    filter.type = 'highpass';
    filter.frequency.setValueAtTime(4500, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume * 0.8, now + 0.0015);
    gain.gain.linearRampToValueAtTime(volume, now + totalDur - 0.004);
    gain.gain.linearRampToValueAtTime(0.0001, now + totalDur + 0.005);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.buses.uiBus);

    osc.onended = () => {
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already disconnected
      }
    };

    osc.start(now);
    osc.stop(now + totalDur + 0.007);
  }

  dispose() {
    this._bytesCache.clear();
    this._decodedCache.clear();
    this._flightNotified = false;
    this._lastTypeTime = 0;
    this.buses = null;
    this.noiseBuffers = null;
    this.ready = false;
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }
  }
}
