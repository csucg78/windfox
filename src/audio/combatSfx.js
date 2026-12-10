const ROCKET_SAMPLE_URLS = [
  './audio/rocket_launch_1.mp3',
  './audio/rocket_launch_2.mp3',
  './audio/rocket_launch_3.mp3',
];
const CHAINGUN_SAMPLE_URLS = [
  './audio/chaingun_burst_1.mp3',
  './audio/chaingun_burst_2.mp3',
  './audio/chaingun_burst_3.mp3',
  './audio/chaingun_burst_4.mp3',
];
const CHAINGUN_BURST_ACTIVE_DURATIONS = [4.65, 3.15, 3.68, 3.98];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Combat & tactical SFX controller:
 * - Rotating 4-burst 30mm chaingun MP3s with procedural synth fallback
 * - Rotating 3-sample rocket/missile launches with synth fallback
 * - Distance-delayed 3-layer explosions, lock tones, metallic scrapes, mission complete arpeggio
 */
export class CombatSfx {
  constructor(engine) {
    this.engine = engine;
    this._rocketBuffers = [null, null, null];
    this._rocketIndex = 0;
    this._chaingunBuffers = [null, null, null, null];
    this._chaingunIndex = 0;
    this._activeChaingun = null;

    engine.onGraphBuilt((ctx) => {
      this._decodeRocketSamples(ctx);
      this._decodeChaingunSamples(ctx);
    });
  }

  prefetch() {
    for (let i = 0; i < ROCKET_SAMPLE_URLS.length; i++) {
      this.engine.fetchBytes(ROCKET_SAMPLE_URLS[i]);
    }
    for (let i = 0; i < CHAINGUN_SAMPLE_URLS.length; i++) {
      this.engine.fetchBytes(CHAINGUN_SAMPLE_URLS[i]);
    }
  }

  _decodeChaingunSamples(ctx) {
    for (let i = 0; i < CHAINGUN_SAMPLE_URLS.length; i++) {
      this.engine
        .fetchBytes(CHAINGUN_SAMPLE_URLS[i])
        .then((buf) => {
          if (!buf || this.engine.ctx !== ctx) return null;
          return ctx.decodeAudioData(buf.slice(0));
        })
        .then((decoded) => {
          if (!decoded || this.engine.ctx !== ctx) return;
          const ch = decoded.getChannelData(0);
          let peak = 0;
          for (let s = 0; s < ch.length; s += 16) {
            const a = Math.abs(ch[s]);
            if (a > peak) peak = a;
          }
          if (peak > 0.002) {
            this._chaingunBuffers[i] = decoded;
          }
        })
        .catch(() => {});
    }
  }

  _decodeRocketSamples(ctx) {
    for (let i = 0; i < ROCKET_SAMPLE_URLS.length; i++) {
      this.engine
        .fetchBytes(ROCKET_SAMPLE_URLS[i])
        .then((buf) => {
          if (!buf || this.engine.ctx !== ctx) return null;
          return ctx.decodeAudioData(buf.slice(0));
        })
        .then((decoded) => {
          if (decoded && this.engine.ctx === ctx) {
            this._rocketBuffers[i] = decoded;
          }
        })
        .catch(() => {});
    }
  }

  _hasChaingunSamples() {
    for (let i = 0; i < this._chaingunBuffers.length; i++) {
      if (this._chaingunBuffers[i]) return true;
    }
    return false;
  }

  _startChaingunBurst() {
    if (!this.engine.isRunning || this.engine.muted) return false;
    const len = this._chaingunBuffers.length;
    let pickedIdx = -1;
    for (let k = 0; k < len; k++) {
      const idx = (this._chaingunIndex + k) % len;
      if (this._chaingunBuffers[idx]) {
        pickedIdx = idx;
        break;
      }
    }
    if (pickedIdx < 0) return false;

    this._chaingunIndex = (pickedIdx + 1) % len;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._chaingunBuffers[pickedIdx];

    const gain = ctx.createGain();
    const peak = this.engine.interiorActive ? 0.74 : 0.88;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    src.connect(gain);
    gain.connect(this.engine.buses.sfxBus);

    const activeRef = {
      src,
      gain,
      startTime: now,
      activeDuration: CHAINGUN_BURST_ACTIVE_DURATIONS[pickedIdx] || 3.0,
    };
    this._activeChaingun = activeRef;
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      if (this._activeChaingun === activeRef) {
        this._activeChaingun = null;
      }
    };
    src.start(now);
    return true;
  }

  stopChaingunBurst(fadeTau = 0.032) {
    const active = this._activeChaingun;
    if (!active || !this.engine.ctx) return;
    this._activeChaingun = null;
    const now = this.engine.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 5.0);
    } catch {
      // Ignore already-stopped source
    }
  }

  /**
   * Drives rotating 4-burst 30mm chaingun audio synced to trigger state.
   */
  setCannonFiring(firing, canStart = true) {
    if (!firing) {
      if (this._activeChaingun) this.stopChaingunBurst(0.032);
      return;
    }
    if (!this.engine.isRunning || this.engine.muted) {
      if (this._activeChaingun) this.stopChaingunBurst(0.02);
      return;
    }
    if (!this._hasChaingunSamples()) return;

    const current = this._activeChaingun;
    if (!current) {
      if (canStart) this._startChaingunBurst();
    } else if (this.engine.ctx.currentTime - current.startTime >= current.activeDuration) {
      this.stopChaingunBurst(0.025);
      this._startChaingunBurst();
    }
  }

  _playRocketSample(gainPeak = 0.72, playbackRate = 1.0) {
    if (!this.engine.isRunning || this.engine.muted) return false;
    const len = this._rocketBuffers.length;
    let pickedIdx = -1;
    for (let k = 0; k < len; k++) {
      const idx = (this._rocketIndex + k) % len;
      if (this._rocketBuffers[idx]) {
        pickedIdx = idx;
        break;
      }
    }
    if (pickedIdx < 0) return false;

    this._rocketIndex = (pickedIdx + 1) % len;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._rocketBuffers[pickedIdx];
    src.playbackRate.value = playbackRate;
    const gain = ctx.createGain();
    gain.gain.value = gainPeak;
    src.connect(gain);
    gain.connect(this.engine.buses.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start(now);
    return true;
  }

  playCannonShot() {
    if (!this.engine.isRunning || this.engine.muted) return;
    if (this._hasChaingunSamples()) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus } = this.engine.buses;
    const { pinkBuffer } = this.engine.noiseBuffers;

    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(170, now);
    thump.frequency.exponentialRampToValueAtTime(52, now + 0.06);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.24, now + 0.004);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    thump.connect(thumpGain);
    thumpGain.connect(sfxBus);
    thump.onended = () => {
      thump.disconnect();
      thumpGain.disconnect();
    };
    thump.start(now);
    thump.stop(now + 0.075);

    const crack = ctx.createBufferSource();
    crack.buffer = pinkBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 950;
    bpf.Q.value = 1.3;
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.001, now);
    crackGain.gain.linearRampToValueAtTime(0.28, now + 0.003);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    crack.connect(bpf);
    bpf.connect(crackGain);
    crackGain.connect(sfxBus);
    crack.onended = () => {
      crack.disconnect();
      bpf.disconnect();
      crackGain.disconnect();
    };
    crack.start(now, Math.random() * 2.5, 0.065);
  }

  playMissileLaunch() {
    if (!this.engine.isRunning || this.engine.muted) return;
    if (this._playRocketSample(0.88, 0.94)) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.005;
    const { sfxBus } = this.engine.buses;
    const { pinkBuffer } = this.engine.noiseBuffers;

    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(120, now);
    thump.frequency.exponentialRampToValueAtTime(45, now + 0.22);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.28, now + 0.015);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    thump.connect(thumpGain);
    thumpGain.connect(sfxBus);
    thump.onended = () => {
      thump.disconnect();
      thumpGain.disconnect();
    };
    thump.start(now);
    thump.stop(now + 0.26);

    const whoosh = ctx.createBufferSource();
    whoosh.buffer = pinkBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.Q.value = 1.1;
    bpf.frequency.setValueAtTime(380, now);
    bpf.frequency.exponentialRampToValueAtTime(1750, now + 0.14);
    bpf.frequency.exponentialRampToValueAtTime(620, now + 0.45);
    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(0.32, now + 0.04);
    wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    whoosh.connect(bpf);
    bpf.connect(wGain);
    wGain.connect(sfxBus);
    whoosh.onended = () => {
      whoosh.disconnect();
      bpf.disconnect();
      wGain.disconnect();
    };
    whoosh.start(now, Math.random() * 2.0, 0.48);
  }

  playLockTone(locked = false) {
    if (!this.engine.isRunning || this.engine.muted) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = locked ? 'sine' : 'triangle';
    const f0 = locked ? 1560 : 880;
    const f1 = locked ? 1960 : 1080;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + (locked ? 0.14 : 0.07));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(locked ? 0.095 : 0.055, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, now + (locked ? 0.16 : 0.08));
    osc.connect(env);
    env.connect(this.engine.buses.sfxBus);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + (locked ? 0.18 : 0.095));
  }

  playRocketShot() {
    if (!this.engine.isRunning || this.engine.muted) return;
    if (this._playRocketSample(0.62, 1.0 + (Math.random() - 0.5) * 0.04)) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus } = this.engine.buses;
    const { pinkBuffer } = this.engine.noiseBuffers;

    const punch = ctx.createOscillator();
    const pGain = ctx.createGain();
    punch.type = 'sawtooth';
    punch.frequency.setValueAtTime(160, now);
    punch.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    pGain.gain.setValueAtTime(0.001, now);
    pGain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    punch.connect(pGain);
    pGain.connect(sfxBus);
    punch.onended = () => {
      punch.disconnect();
      pGain.disconnect();
    };
    punch.start(now);
    punch.stop(now + 0.16);

    const tear = ctx.createBufferSource();
    tear.buffer = pinkBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.Q.value = 1.3;
    bpf.frequency.setValueAtTime(620, now);
    bpf.frequency.exponentialRampToValueAtTime(2200, now + 0.12);
    bpf.frequency.exponentialRampToValueAtTime(780, now + 0.28);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.28, now + 0.018);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    tear.connect(bpf);
    bpf.connect(tGain);
    tGain.connect(sfxBus);
    tear.onended = () => {
      tear.disconnect();
      bpf.disconnect();
      tGain.disconnect();
    };
    tear.start(now, Math.random() * 2.0, 0.3);
  }

  playExplosion(distance = 60) {
    if (!this.engine.isRunning || this.engine.muted) return;
    const ctx = this.engine.ctx;
    const delay = clamp(distance / 800, 0, 0.16);
    const now = ctx.currentTime + 0.005 + delay;
    const { sfxBus } = this.engine.buses;
    const { brownBuffer, pinkBuffer } = this.engine.noiseBuffers;
    const atten = clamp(1 - distance / 750, 0.22, 1.0);

    const crack = ctx.createBufferSource();
    crack.buffer = pinkBuffer;
    const cBpf = ctx.createBiquadFilter();
    cBpf.type = 'bandpass';
    cBpf.frequency.setValueAtTime(1650, now);
    cBpf.Q.value = 0.85;
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.001, now);
    cGain.gain.linearRampToValueAtTime(0.42 * atten, now + 0.005);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    crack.connect(cBpf);
    cBpf.connect(cGain);
    cGain.connect(sfxBus);
    crack.onended = () => {
      crack.disconnect();
      cBpf.disconnect();
      cGain.disconnect();
    };
    crack.start(now, Math.random() * 2.0, 0.16);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(88, now + 0.025);
    sub.frequency.exponentialRampToValueAtTime(19, now + 0.95);
    subGain.gain.setValueAtTime(0.001, now + 0.025);
    subGain.gain.linearRampToValueAtTime(0.62 * atten, now + 0.045);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.98);
    sub.connect(subGain);
    subGain.connect(sfxBus);
    sub.onended = () => {
      sub.disconnect();
      subGain.disconnect();
    };
    sub.start(now + 0.025);
    sub.stop(now + 1.0);

    const blast = ctx.createBufferSource();
    blast.buffer = brownBuffer;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.Q.value = 1.25;
    lpf.frequency.setValueAtTime(820, now + 0.02);
    lpf.frequency.exponentialRampToValueAtTime(85, now + 1.45);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.001, now + 0.02);
    bGain.gain.linearRampToValueAtTime(0.8 * atten, now + 0.035);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);
    blast.connect(lpf);
    lpf.connect(bGain);
    bGain.connect(sfxBus);
    blast.onended = () => {
      blast.disconnect();
      lpf.disconnect();
      bGain.disconnect();
    };
    blast.start(now + 0.02, Math.random() * 1.5, 1.5);
  }

  playImpactScrape(intensity = 0.6) {
    if (!this.engine.isRunning || this.engine.muted) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus } = this.engine.buses;
    const { pinkBuffer } = this.engine.noiseBuffers;
    const lvl = clamp(intensity, 0.15, 1.0);

    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(110, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    thudGain.gain.setValueAtTime(0.001, now);
    thudGain.gain.linearRampToValueAtTime(0.32 * lvl, now + 0.008);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    thud.connect(thudGain);
    thudGain.connect(sfxBus);
    thud.onended = () => {
      thud.disconnect();
      thudGain.disconnect();
    };
    thud.start(now);
    thud.stop(now + 0.22);

    const scrape = ctx.createBufferSource();
    scrape.buffer = pinkBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 1400;
    bpf.Q.value = 1.6;
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.28 * lvl, now + 0.01);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    scrape.connect(bpf);
    bpf.connect(sGain);
    sGain.connect(sfxBus);
    scrape.onended = () => {
      scrape.disconnect();
      bpf.disconnect();
      sGain.disconnect();
    };
    scrape.start(now, Math.random() * 2.0, 0.24);
  }

  playMissionComplete() {
    if (!this.engine.isRunning || this.engine.muted) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.02;
    const { sfxBus } = this.engine.buses;
    const notes = [440, 554.37, 659.25, 880];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const dur = idx === notes.length - 1 ? 0.65 : 0.22;
      for (const [type, detune, peak] of [
        ['triangle', 0, 0.14],
        ['sine', 1.004, 0.09],
      ]) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(detune ? freq * detune : freq, start);
        env.gain.setValueAtTime(0.0001, start);
        env.gain.linearRampToValueAtTime(peak, start + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(env);
        env.connect(sfxBus);
        osc.onended = () => {
          osc.disconnect();
          env.disconnect();
        };
        osc.start(start);
        osc.stop(start + dur + 0.02);
      }
    });
  }

  playFlightModeChime(isAcro) {
    if (!this.engine.isRunning || this.engine.muted) return;
    const now = this.engine.ctx.currentTime + 0.005;
    const sfxBus = this.engine.buses.sfxBus;
    if (isAcro) {
      this.engine.playTone(988, now, 0.055, 0.085, 'triangle', null, sfxBus);
      this.engine.playTone(1480, now + 0.065, 0.1, 0.1, 'triangle', null, sfxBus);
    } else {
      this.engine.playTone(1318, now, 0.055, 0.075, 'sine', null, sfxBus);
      this.engine.playTone(880, now + 0.068, 0.095, 0.085, 'sine', null, sfxBus);
    }
  }

  dispose() {
    this.stopChaingunBurst(0.01);
    this._rocketBuffers = [null, null, null];
    this._chaingunBuffers = [null, null, null, null];
    this._rocketIndex = 0;
    this._chaingunIndex = 0;
  }
}
