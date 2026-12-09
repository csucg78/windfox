/**
 * 1980s Bell 222A / Airwolf hybrid Web Audio engine combining lossless FLAC loops
 * (Lair cavern wind, External rotor hover, Cockpit interior acoustics) and MP3
 * tactical SFX (afterburner ignition, alternating rocket launches, landing gear
 * cycle) with synthesized fallback audio, cockpit avionics telemetry, 30mm chain
 * guns, and layered blasts.
 */

const MASTER_NOMINAL_GAIN = 0.78;
const CRUISE_MAX_SPEED_MPS = 190 / 2.236936;
const NOMINAL_ROTOR_RPM = 348;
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
// Active firing windows (before reverb tail) for the 4 rotating Airwolf chaingun bursts
const CHAINGUN_BURST_ACTIVE_DURATIONS = [4.65, 3.15, 3.68, 3.98];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export class WindFoxAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.interiorActive = false;
    this.jetLevel = 0;
    this.nextAmbientTimer = 3.5;

    // Edge-trigger state trackers (initialized on first update frame)
    this.initializedFlags = false;
    this.prevWeaponsOut = false;
    this.prevGearDown = true;
    this.prevTurboFuel = 1.0;
    this.prevRefueling = false;
    this.prevTurbo = false;
    this.prevTurboBlockedByGear = false;
    this.prevFlightMode = 'sas';

    this._nodes = null;
    this._sources = [];
    this._sampleBufferPromise = null;
    this._sampleSource = null;
    this._sampleLoaded = false;
    this._lairBufferPromise = null;
    this._lairSource = null;
    this._lairLoaded = false;
    this._lastLairGain = -1;
    this._afterburnerBufferPromise = null;
    this._afterburnerAudioBuffer = null;
    this._activeAfterburner = null;
    this._gearBufferPromise = null;
    this._gearAudioBuffer = null;
    this._activeGearCycle = null;
    this._extBufferPromise = null;
    this._extSource = null;
    this._extLoaded = false;
    this._uiCtx = null;
    this._lastTypeTime = 0;
    this._lastExtGain = -1;
    this._lastExtRate = -1;
    this._lastExtShelfGain = -999;
    this._lastExtLpfFreq = -1;
    this._rocketBufferPromises = null;
    this._rocketAudioBuffers = [null, null, null];
    this._rocketIndex = 0;
    this._chaingunBufferPromises = null;
    this._chaingunAudioBuffers = [null, null, null, null];
    this._chaingunIndex = 0;
    this._activeChaingun = null;
    this._cannonFiring = false;
    this._paramAccum = 0;
    this._forceParamSync = true;
    this._prefetchCockpitSample();
    this._prefetchLairAmbience();
    this._prefetchAfterburnerSample();
    this._prefetchGearSample();
    this._prefetchExternalHover();
    this._prefetchRocketSamples();
    this._prefetchChaingunSamples();
  }

  _fetchAudioBytes(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null);
  }

  _prefetchCockpitSample() {
    if (!this._sampleBufferPromise) {
      this._sampleBufferPromise = this._fetchAudioBytes('./audio/cockpit_interior_loop.flac');
    }
    return this._sampleBufferPromise;
  }

  _prefetchLairAmbience() {
    if (!this._lairBufferPromise) {
      this._lairBufferPromise = this._fetchAudioBytes('./audio/lair_ambience_loop.flac');
    }
    return this._lairBufferPromise;
  }

  _prefetchAfterburnerSample() {
    if (!this._afterburnerBufferPromise) {
      this._afterburnerBufferPromise = this._fetchAudioBytes('./audio/afterburner_engage.mp3');
    }
    return this._afterburnerBufferPromise;
  }

  _prefetchGearSample() {
    if (!this._gearBufferPromise) {
      this._gearBufferPromise = this._fetchAudioBytes('./audio/gear_cycle.mp3');
    }
    return this._gearBufferPromise;
  }

  _prefetchExternalHover() {
    if (!this._extBufferPromise) {
      this._extBufferPromise = this._fetchAudioBytes('./audio/external_hover_loop.flac');
    }
    return this._extBufferPromise;
  }

  _prefetchRocketSamples() {
    if (!this._rocketBufferPromises) {
      this._rocketBufferPromises = ROCKET_SAMPLE_URLS.map((url) => this._fetchAudioBytes(url));
    }
    return this._rocketBufferPromises;
  }

  _prefetchChaingunSamples() {
    if (!this._chaingunBufferPromises) {
      this._chaingunBufferPromises = CHAINGUN_SAMPLE_URLS.map((url) => this._fetchAudioBytes(url));
    }
    return this._chaingunBufferPromises;
  }

  _computeLairTargetGain(state) {
    if (this.muted || !state || !state.inLair) return 0;
    const y = state.position ? state.position.y : 0;
    const heightFade = clamp(1 - (y - 14) / 34, 0, 1);
    return (this.interiorActive ? 0.42 : 0.72) * heightFade;
  }

  _applyMasterGain() {
    if (!this.ctx || !this._nodes) return;
    const now = this.ctx.currentTime;
    const interiorTarget = this.interiorActive && !this.muted ? MASTER_NOMINAL_GAIN : 0;
    const sfxTarget = this.muted ? 0 : 0.85;
    this._nodes.masterGain.gain.setTargetAtTime(interiorTarget, now, 0.06);
    this._nodes.sfxGain.gain.setTargetAtTime(sfxTarget, now, 0.03);
    if (this.muted && this._nodes.lairAmbienceGain) {
      this._nodes.lairAmbienceGain.gain.setTargetAtTime(0, now, 0.06);
    }
    if ((this.muted || this.interiorActive) && this._nodes.externalHoverGain) {
      this._nodes.externalHoverGain.gain.setTargetAtTime(0, now, 0.07);
    }
    this._lastLairGain = -1;
    this._lastExtGain = -1;
    this._lastExtRate = -1;
    this._lastExtShelfGain = -999;
    this._lastExtLpfFreq = -1;
  }

  /**
   * Restricts interior cockpit audio playback strictly to Cockpit view.
   */
  setInteriorActive(active) {
    this.interiorActive = Boolean(active);
    if (this.interiorActive) {
      this._forceParamSync = true;
    }
    this._applyMasterGain();
  }

  /**
   * Lazily initializes and resumes the AudioContext on a user gesture.
   * Safe to call repeatedly.
   */
  unlock() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this._buildGraph();
      }
      if (this.ctx.state === 'suspended') {
        const resumePromise = this.ctx.resume();
        if (resumePromise && typeof resumePromise.catch === 'function') {
          resumePromise.catch(() => {});
        }
      }
      this._applyMasterGain();
      return true;
    } catch {
      return false;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this._stopAfterburnerEngage(0.05);
      this._stopGearCycle(0.04);
      this._stopChaingunBurst(0.02);
    } else {
      this.unlock();
      this._forceParamSync = true;
    }
    this._applyMasterGain();
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  getStatus() {
    if (!this.ctx || !this.ready || this.ctx.state !== 'running') {
      return 'STANDBY';
    }
    return this.muted ? 'MUTE' : 'ON';
  }

  _createNoiseBuffers(ctx) {
    const durationSec = 4;
    const length = Math.floor(ctx.sampleRate * durationSec);

    // Warm brown noise (leaky integrator) for muffled sub-200 Hz rotor thump & thrust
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
    // Cross-fade loop seam & normalize
    const crossSamples = Math.min(2048, Math.floor(length * 0.05));
    for (let i = 0; i < crossSamples; i++) {
      const t = i / crossSamples;
      brownData[i] = brownData[i] * t + brownData[length - crossSamples + i] * (1 - t);
    }
    const brownScale = 0.85 / maxBrown;
    for (let i = 0; i < length; i++) {
      brownData[i] *= brownScale;
    }

    // Paul Kellet 7-pole pink noise filter for enclosed cabin airflow & jet roar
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

  _buildGraph() {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const { brownBuffer, pinkBuffer } = this._createNoiseBuffers(ctx);

    // Master Cabin Bus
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

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.15;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0, now);

    // Combat SFX bus plays in both External and Cockpit views (still respects mute)
    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 1.0;

    const sfxGain = ctx.createGain();
    sfxGain.gain.setValueAtTime(this.muted ? 0 : 0.85, now);

    // Avionics bus bypasses heavy low-end cabin coloration so telemetry pings stay crisp
    const avionicsBus = ctx.createGain();
    avionicsBus.gain.value = 1.0;

    // Synth cabin bed submix (fades cleanly to 0 once authentic cockpit WAV loop is decoded)
    const synthCabinBedGain = ctx.createGain();
    synthCabinBedGain.gain.setValueAtTime(1.0, now);
    synthCabinBedGain.connect(cabinSum);

    // Authentic clean Airwolf cockpit interior loop (gated strictly by masterGain)
    const cockpitSampleGain = ctx.createGain();
    cockpitSampleGain.gain.setValueAtTime(0, now);

    const cockpitSampleVca = ctx.createGain();
    cockpitSampleVca.gain.setValueAtTime(1.0, now);

    const cockpitSampleLowShelf = ctx.createBiquadFilter();
    cockpitSampleLowShelf.type = 'lowshelf';
    cockpitSampleLowShelf.frequency.value = 125;
    cockpitSampleLowShelf.gain.value = 0;

    const cockpitSampleLPF = ctx.createBiquadFilter();
    cockpitSampleLPF.type = 'lowpass';
    cockpitSampleLPF.frequency.value = 11000;
    cockpitSampleLPF.Q.value = 0.7;

    cockpitSampleGain.connect(cockpitSampleVca);
    cockpitSampleVca.connect(cockpitSampleLowShelf);
    cockpitSampleLowShelf.connect(cockpitSampleLPF);
    cockpitSampleLPF.connect(masterGain);

    // Volcanic cavern wind ambience (plays inside Lair in both External & Cockpit views)
    const lairAmbienceGain = ctx.createGain();
    lairAmbienceGain.gain.setValueAtTime(0, now);
    lairAmbienceGain.connect(compressor);

    // External Bell 222A rotor/turbine hover loop (plays in External view)
    const externalHoverGain = ctx.createGain();
    externalHoverGain.gain.setValueAtTime(0, now);

    const externalHoverVca = ctx.createGain();
    externalHoverVca.gain.setValueAtTime(1.0, now);

    const externalHoverLowShelf = ctx.createBiquadFilter();
    externalHoverLowShelf.type = 'lowshelf';
    externalHoverLowShelf.frequency.value = 135;
    externalHoverLowShelf.gain.value = 0;

    const externalHoverLPF = ctx.createBiquadFilter();
    externalHoverLPF.type = 'lowpass';
    externalHoverLPF.frequency.value = 12000;
    externalHoverLPF.Q.value = 0.7;

    externalHoverGain.connect(externalHoverVca);
    externalHoverVca.connect(externalHoverLowShelf);
    externalHoverLowShelf.connect(externalHoverLPF);
    externalHoverLPF.connect(compressor);

    cabinSum.connect(cabinLowShelf);
    cabinLowShelf.connect(cabinAirLPF);
    avionicsBus.connect(cabinAirLPF);
    cabinAirLPF.connect(masterGain);
    masterGain.connect(compressor);

    sfxBus.connect(sfxGain);
    sfxGain.connect(compressor);

    compressor.connect(ctx.destination);

    // Looping noise sources
    const brownSrcRotor = ctx.createBufferSource();
    brownSrcRotor.buffer = brownBuffer;
    brownSrcRotor.loop = true;

    const brownSrcJet = ctx.createBufferSource();
    brownSrcJet.buffer = brownBuffer;
    brownSrcJet.loop = true;

    const pinkSrcAirflow = ctx.createBufferSource();
    pinkSrcAirflow.buffer = pinkBuffer;
    pinkSrcAirflow.loop = true;

    const pinkSrcJet = ctx.createBufferSource();
    pinkSrcJet.buffer = pinkBuffer;
    pinkSrcJet.loop = true;

    // Layer 1: Two-bladed Bell 222 Cabin Rotor Thump & Airframe Resonances
    const rotorLPF = ctx.createBiquadFilter();
    rotorLPF.type = 'lowpass';
    rotorLPF.frequency.value = 210;
    rotorLPF.Q.value = 2.2;

    const rotorThumpVca = ctx.createGain();
    rotorThumpVca.gain.setValueAtTime(0.26, now);

    const bladeLfo1 = ctx.createOscillator();
    bladeLfo1.type = 'sine';
    bladeLfo1.frequency.setValueAtTime(11.6, now);

    const bladeLfo2 = ctx.createOscillator();
    bladeLfo2.type = 'sine';
    bladeLfo2.frequency.setValueAtTime(23.2, now);

    const bladeModGain1 = ctx.createGain();
    bladeModGain1.gain.setValueAtTime(0.18, now);

    const bladeModGain2 = ctx.createGain();
    bladeModGain2.gain.setValueAtTime(0.063, now);

    brownSrcRotor.connect(rotorLPF);
    rotorLPF.connect(rotorThumpVca);
    rotorThumpVca.connect(synthCabinBedGain);

    const sampleBladeModGain1 = ctx.createGain();
    sampleBladeModGain1.gain.setValueAtTime(0, now);

    const sampleBladeModGain2 = ctx.createGain();
    sampleBladeModGain2.gain.setValueAtTime(0, now);

    const extBladeModGain1 = ctx.createGain();
    extBladeModGain1.gain.setValueAtTime(0, now);

    const extBladeModGain2 = ctx.createGain();
    extBladeModGain2.gain.setValueAtTime(0, now);

    bladeLfo1.connect(bladeModGain1);
    bladeLfo2.connect(bladeModGain2);
    bladeModGain1.connect(rotorThumpVca.gain);
    bladeModGain2.connect(rotorThumpVca.gain);

    bladeLfo1.connect(sampleBladeModGain1);
    bladeLfo2.connect(sampleBladeModGain2);
    sampleBladeModGain1.connect(cockpitSampleVca.gain);
    sampleBladeModGain2.connect(cockpitSampleVca.gain);

    bladeLfo1.connect(extBladeModGain1);
    bladeLfo2.connect(extBladeModGain2);
    extBladeModGain1.connect(externalHoverVca.gain);
    extBladeModGain2.connect(externalHoverVca.gain);

    // 58.6 Hz Cabin Drum + 145 / 179 / 249 Hz Airframe Harmonic Cluster
    const drumOsc = ctx.createOscillator();
    drumOsc.type = 'sine';
    drumOsc.frequency.setValueAtTime(58.6, now);

    const drumVca = ctx.createGain();
    drumVca.gain.setValueAtTime(0.2, now);

    const drumModGain = ctx.createGain();
    drumModGain.gain.setValueAtTime(0.05, now);

    drumOsc.connect(drumVca);
    drumVca.connect(synthCabinBedGain);
    bladeLfo1.connect(drumModGain);
    drumModGain.connect(drumVca.gain);

    const mode145Osc = ctx.createOscillator();
    mode145Osc.type = 'triangle';
    mode145Osc.frequency.setValueAtTime(145, now);

    const mode179Osc = ctx.createOscillator();
    mode179Osc.type = 'sine';
    mode179Osc.frequency.setValueAtTime(179, now);

    const mode249Osc = ctx.createOscillator();
    mode249Osc.type = 'sine';
    mode249Osc.frequency.setValueAtTime(249, now);

    const modesLPF = ctx.createBiquadFilter();
    modesLPF.type = 'lowpass';
    modesLPF.frequency.value = 380;
    modesLPF.Q.value = 0.8;

    const modesGain = ctx.createGain();
    modesGain.gain.setValueAtTime(0.085, now);

    mode145Osc.connect(modesLPF);
    mode179Osc.connect(modesLPF);
    mode249Osc.connect(modesLPF);
    modesLPF.connect(modesGain);
    modesGain.connect(synthCabinBedGain);

    // Layer 2: Twin Turboshaft 520 Hz Gearbox Hum & 2780 Hz Inverter Shimmer + Cabin Airflow
    const gearboxOscA = ctx.createOscillator();
    gearboxOscA.type = 'triangle';
    gearboxOscA.frequency.setValueAtTime(519, now);

    const gearboxOscB = ctx.createOscillator();
    gearboxOscB.type = 'sine';
    gearboxOscB.frequency.setValueAtTime(523, now);

    const gearboxBPF = ctx.createBiquadFilter();
    gearboxBPF.type = 'bandpass';
    gearboxBPF.frequency.value = 520;
    gearboxBPF.Q.value = 3.2;

    const gearboxGain = ctx.createGain();
    gearboxGain.gain.setValueAtTime(0.065, now);

    gearboxOscA.connect(gearboxBPF);
    gearboxOscB.connect(gearboxBPF);
    gearboxBPF.connect(gearboxGain);
    gearboxGain.connect(synthCabinBedGain);

    const invOscA = ctx.createOscillator();
    invOscA.type = 'sine';
    invOscA.frequency.setValueAtTime(2775, now);

    const invOscB = ctx.createOscillator();
    invOscB.type = 'sine';
    invOscB.frequency.setValueAtTime(2783, now);

    const invGain = ctx.createGain();
    invGain.gain.setValueAtTime(0.012, now);

    invOscA.connect(invGain);
    invOscB.connect(invGain);
    invGain.connect(synthCabinBedGain);

    const airflowBPF = ctx.createBiquadFilter();
    airflowBPF.type = 'bandpass';
    airflowBPF.frequency.value = 260;
    airflowBPF.Q.value = 0.75;

    const airflowGain = ctx.createGain();
    airflowGain.gain.setValueAtTime(0.03, now);

    pinkSrcAirflow.connect(airflowBPF);
    airflowBPF.connect(airflowGain);
    airflowGain.connect(cabinSum);

    // Layer 3: 300 MPH Supersonic Turbojet Afterburner & Spool-Up/Down
    const jetOscA = ctx.createOscillator();
    jetOscA.type = 'sine';
    jetOscA.frequency.setValueAtTime(620, now);

    const jetOscB = ctx.createOscillator();
    jetOscB.type = 'sawtooth';
    jetOscB.frequency.setValueAtTime(1040, now);

    const jetWhineLPF = ctx.createBiquadFilter();
    jetWhineLPF.type = 'lowpass';
    jetWhineLPF.frequency.value = 3200;
    jetWhineLPF.Q.value = 0.8;

    const jetWhineGain = ctx.createGain();
    jetWhineGain.gain.setValueAtTime(0, now);

    jetOscA.connect(jetWhineGain);
    jetOscB.connect(jetWhineLPF);
    jetWhineLPF.connect(jetWhineGain);
    jetWhineGain.connect(cabinSum);

    const jetRoarBPF = ctx.createBiquadFilter();
    jetRoarBPF.type = 'bandpass';
    jetRoarBPF.frequency.value = 240;
    jetRoarBPF.Q.value = 1.0;

    const jetRoarGain = ctx.createGain();
    jetRoarGain.gain.setValueAtTime(0, now);

    pinkSrcJet.connect(jetRoarBPF);
    jetRoarBPF.connect(jetRoarGain);
    jetRoarGain.connect(cabinSum);

    const jetSubLPF = ctx.createBiquadFilter();
    jetSubLPF.type = 'lowpass';
    jetSubLPF.frequency.value = 110;
    jetSubLPF.Q.value = 0.9;

    const jetSubGain = ctx.createGain();
    jetSubGain.gain.setValueAtTime(0, now);

    brownSrcJet.connect(jetSubLPF);
    jetSubLPF.connect(jetSubGain);
    jetSubGain.connect(cabinSum);

    const allSources = [
      brownSrcRotor,
      brownSrcJet,
      pinkSrcAirflow,
      pinkSrcJet,
      bladeLfo1,
      bladeLfo2,
      drumOsc,
      mode145Osc,
      mode179Osc,
      mode249Osc,
      gearboxOscA,
      gearboxOscB,
      invOscA,
      invOscB,
      jetOscA,
      jetOscB,
    ];
    for (const src of allSources) {
      src.start(now);
    }

    this._sources = allSources;
    this._nodes = {
      masterGain,
      cabinLowShelf,
      synthCabinBedGain,
      cockpitSampleGain,
      cockpitSampleVca,
      cockpitSampleLowShelf,
      cockpitSampleLPF,
      sampleBladeModGain1,
      sampleBladeModGain2,
      lairAmbienceGain,
      externalHoverGain,
      externalHoverVca,
      externalHoverLowShelf,
      externalHoverLPF,
      extBladeModGain1,
      extBladeModGain2,
      sfxBus,
      sfxGain,
      brownBuffer,
      pinkBuffer,
      avionicsBus,
      rotorLPF,
      rotorThumpVca,
      bladeLfo1,
      bladeLfo2,
      bladeModGain1,
      bladeModGain2,
      drumOsc,
      drumVca,
      drumModGain,
      mode145Osc,
      mode179Osc,
      mode249Osc,
      modesGain,
      gearboxOscA,
      gearboxOscB,
      gearboxBPF,
      gearboxGain,
      invOscA,
      invOscB,
      invGain,
      airflowBPF,
      airflowGain,
      jetOscA,
      jetOscB,
      jetWhineGain,
      jetRoarBPF,
      jetRoarGain,
      jetSubLPF,
      jetSubGain,
    };

    this.ready = true;
    this._attachCockpitSample();
    this._attachLairAmbience();
    this._attachExternalHover();
    this._decodeAfterburnerSample();
    this._decodeGearSample();
    this._decodeRocketSamples();
    this._decodeChaingunSamples();
  }

  _decodeChaingunSamples() {
    const ctx = this.ctx;
    if (!ctx) return;
    const promises = this._prefetchChaingunSamples();
    for (let i = 0; i < promises.length; i++) {
      promises[i]
        .then((arrayBuf) => {
          if (!arrayBuf || !this.ctx || this.ctx !== ctx) return null;
          return ctx.decodeAudioData(arrayBuf.slice(0));
        })
        .then((decoded) => {
          if (decoded && this.ctx === ctx) {
            // Reject completely silent/corrupt buffers so synth cannon fallback stays active
            const ch = decoded.getChannelData(0);
            let peak = 0;
            for (let s = 0; s < ch.length; s += 16) {
              const a = Math.abs(ch[s]);
              if (a > peak) peak = a;
            }
            if (peak > 0.002) {
              this._chaingunAudioBuffers[i] = decoded;
            }
          }
        })
        .catch(() => {});
    }
  }

  _hasChaingunSamples() {
    for (let i = 0; i < this._chaingunAudioBuffers.length; i++) {
      if (this._chaingunAudioBuffers[i]) return true;
    }
    return false;
  }

  _startChaingunBurst() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return false;
    }
    const len = this._chaingunAudioBuffers.length;
    let pickedIdx = -1;
    for (let k = 0; k < len; k++) {
      const idx = (this._chaingunIndex + k) % len;
      if (this._chaingunAudioBuffers[idx]) {
        pickedIdx = idx;
        break;
      }
    }
    if (pickedIdx < 0) return false;

    this._chaingunIndex = (pickedIdx + 1) % len;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._chaingunAudioBuffers[pickedIdx];

    const gain = ctx.createGain();
    const peak = this.interiorActive ? 0.74 : 0.88;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    src.connect(gain);
    gain.connect(this._nodes.sfxBus);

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

  _stopChaingunBurst(fadeTau = 0.032) {
    const active = this._activeChaingun;
    if (!active || !this.ctx) return;
    this._activeChaingun = null;
    const now = this.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 5.0);
    } catch {
      // Ignore already-stopped source
    }
  }

  /**
   * Drives rotating 3-burst 30mm chaingun audio synced to trigger state.
   */
  setCannonFiring(firing, canStart = true) {
    const active = Boolean(firing);
    this._cannonFiring = active;
    if (!active) {
      if (this._activeChaingun) {
        this._stopChaingunBurst(0.032);
      }
      return;
    }
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      if (this._activeChaingun) {
        this._stopChaingunBurst(0.02);
      }
      return;
    }
    if (!this._hasChaingunSamples()) return;

    const current = this._activeChaingun;
    if (!current) {
      if (canStart) {
        this._startChaingunBurst();
      }
    } else if (this.ctx.currentTime - current.startTime >= current.activeDuration) {
      // Seamless rotation to the next burst sample when held past active fire duration
      this._stopChaingunBurst(0.025);
      this._startChaingunBurst();
    }
  }

  _decodeRocketSamples() {
    const ctx = this.ctx;
    if (!ctx) return;
    const promises = this._prefetchRocketSamples();
    for (let i = 0; i < promises.length; i++) {
      promises[i]
        .then((arrayBuf) => {
          if (!arrayBuf || !this.ctx || this.ctx !== ctx) return null;
          return ctx.decodeAudioData(arrayBuf.slice(0));
        })
        .then((decoded) => {
          if (decoded && this.ctx === ctx) {
            this._rocketAudioBuffers[i] = decoded;
          }
        })
        .catch(() => {});
    }
  }

  _playRocketSample(gainPeak = 0.72, playbackRate = 1.0) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return false;
    }
    const len = this._rocketAudioBuffers.length;
    let pickedIdx = -1;
    for (let k = 0; k < len; k++) {
      const idx = (this._rocketIndex + k) % len;
      if (this._rocketAudioBuffers[idx]) {
        pickedIdx = idx;
        break;
      }
    }
    if (pickedIdx < 0) return false;

    this._rocketIndex = (pickedIdx + 1) % len;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._rocketAudioBuffers[pickedIdx];
    src.playbackRate.value = playbackRate;
    const gain = ctx.createGain();
    gain.gain.value = gainPeak;
    src.connect(gain);
    gain.connect(this._nodes.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };
    src.start(now);
    return true;
  }

  async _decodeAfterburnerSample() {
    const ctx = this.ctx;
    if (!ctx || this._afterburnerAudioBuffer) return;

    try {
      const arrayBuf = await this._prefetchAfterburnerSample();
      if (!arrayBuf || !this.ctx || this.ctx !== ctx) return;
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (!this.ctx || this.ctx !== ctx) return;
      this._afterburnerAudioBuffer = decoded;
    } catch {
      // Keep synth ignition fallback active if decode fails
    }
  }

  _startAfterburnerEngage() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    this._stopAfterburnerEngage(0.05);

    if (!this._afterburnerAudioBuffer) {
      this._triggerTurboIgnition();
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._afterburnerAudioBuffer;
    const gain = ctx.createGain();
    const peak = this.interiorActive ? 0.78 : 0.96;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    src.connect(gain);
    gain.connect(this._nodes.sfxBus);

    const activeRef = { src, gain };
    this._activeAfterburner = activeRef;
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      if (this._activeAfterburner === activeRef) {
        this._activeAfterburner = null;
      }
    };
    src.start(now);
  }

  _stopAfterburnerEngage(fadeTau = 0.16) {
    const active = this._activeAfterburner;
    if (!active || !this.ctx) return;
    this._activeAfterburner = null;
    const now = this.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 4.5);
    } catch {
      // Ignore already-stopped source
    }
  }

  async _decodeGearSample() {
    const ctx = this.ctx;
    if (!ctx || this._gearAudioBuffer) return;

    try {
      const arrayBuf = await this._prefetchGearSample();
      if (!arrayBuf || !this.ctx || this.ctx !== ctx) return;
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (!this.ctx || this.ctx !== ctx) return;
      this._gearAudioBuffer = decoded;
    } catch {
      // Keep synth gear servo fallback active if decode fails
    }
  }

  _startGearCycle(gearDown) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    this._stopGearCycle(0.025);

    if (!this._gearAudioBuffer) {
      if (this.interiorActive) {
        this._triggerGearServo(gearDown);
      }
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._gearAudioBuffer;
    const gain = ctx.createGain();
    const peak = this.interiorActive ? 0.72 : 0.85;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    src.connect(gain);
    gain.connect(this._nodes.sfxBus);

    const activeRef = { src, gain };
    this._activeGearCycle = activeRef;
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      if (this._activeGearCycle === activeRef) {
        this._activeGearCycle = null;
      }
    };
    src.start(now);
  }

  _stopGearCycle(fadeTau = 0.04) {
    const active = this._activeGearCycle;
    if (!active || !this.ctx) return;
    this._activeGearCycle = null;
    const now = this.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 4.5);
    } catch {
      // Ignore already-stopped source
    }
  }

  async _attachLoopingSample(bufferPromise, targetGainNode, onAttached) {
    const ctx = this.ctx;
    if (!ctx || !this._nodes || !targetGainNode) return;

    try {
      const arrayBuf = await bufferPromise;
      if (!arrayBuf || !this.ctx || this.ctx !== ctx || !this._nodes) return;

      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (!this.ctx || this.ctx !== ctx || !this._nodes) return;

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.loop = true;
      src.connect(targetGainNode);
      src.start(ctx.currentTime);
      this._sources.push(src);
      onAttached(src, ctx.currentTime);
    } catch {
      // Keep procedural/silent fallback active if sample fetch/decode fails
    }
  }

  _attachCockpitSample() {
    if (this._sampleSource || !this._nodes) return;
    return this._attachLoopingSample(
      this._prefetchCockpitSample(),
      this._nodes.cockpitSampleGain,
      (src, now) => {
        this._sampleSource = src;
        this._sampleLoaded = true;
        this._forceParamSync = true;
        this._nodes.synthCabinBedGain.gain.setTargetAtTime(0, now, 0.08);
        this._nodes.cockpitSampleGain.gain.setTargetAtTime(0.92, now, 0.08);
      }
    );
  }

  _attachLairAmbience() {
    if (this._lairSource || !this._nodes) return;
    return this._attachLoopingSample(
      this._prefetchLairAmbience(),
      this._nodes.lairAmbienceGain,
      (src) => {
        this._lairSource = src;
        this._lairLoaded = true;
        this._lastLairGain = -1;
      }
    );
  }

  _attachExternalHover() {
    if (this._extSource || !this._nodes) return;
    return this._attachLoopingSample(
      this._prefetchExternalHover(),
      this._nodes.externalHoverGain,
      (src) => {
        this._extSource = src;
        this._extLoaded = true;
        this._lastExtGain = -1;
        this._lastExtRate = -1;
        this._lastExtShelfGain = -999;
        this._lastExtLpfFreq = -1;
      }
    );
  }

  _playTone(freq, startTime, duration, gainPeak, type = 'sine', endFreq = null, targetBus = null) {
    if (!this.ctx || !this._nodes) return;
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
    env.connect(targetBus || this._nodes.avionicsBus);

    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };

    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  /**
   * 30mm sponson autocannon round punch + muzzle crack.
   */
  playCannonShot() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    // Real rotating chaingun burst samples handle cannon audio once decoded
    if (this._hasChaingunSamples()) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus, pinkBuffer } = this._nodes;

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

  /**
   * Ventral air-to-ground tactical missile ignition whoosh.
   */
  playMissileLaunch() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    if (this._playRocketSample(0.88, 0.94)) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.005;
    const { sfxBus, pinkBuffer } = this._nodes;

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

  /**
   * 1980s dual-tone TADS lock-on chirp / solid lock tone.
   */
  playLockTone(locked = false) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    const ctx = this.ctx;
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
    env.connect(this._nodes.sfxBus);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + (locked ? 0.18 : 0.095));
  }

  /**
   * High-energy tearing fwoosh for unguided Hydra rocket salvo tubes.
   */
  playRocketShot() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    if (this._playRocketSample(0.62, 1.0 + (Math.random() - 0.5) * 0.04)) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus, pinkBuffer } = this._nodes;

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

  /**
   * Distance-attenuated layered explosion: crack + delayed shockwave boom + debris hiss.
   */
  playExplosion(distance = 60) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    const ctx = this.ctx;
    const delay = clamp(distance / 800, 0, 0.16);
    const now = ctx.currentTime + 0.005 + delay;
    const { sfxBus, brownBuffer, pinkBuffer } = this._nodes;
    const atten = clamp(1 - distance / 750, 0.22, 1.0);

    // 1. Sharp initial detonation crack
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

    // 2. Heavy sub-bass shockwave thump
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

    // 3. Rolling blast rumble + shrapnel tail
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

  /**
   * Metallic crunch & hull thud for non-fatal scrapes and wreckage bounces.
   */
  playImpactScrape(intensity = 0.6) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const { sfxBus, pinkBuffer } = this._nodes;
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

  /**
   * 1980s ascending synth arpeggio when all targets are destroyed.
   */
  playMissionComplete() {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.02;
    const { sfxBus } = this._nodes;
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

  _triggerAmbientTelemetry() {
    const now = this.ctx.currentTime + 0.01;
    const roll = Math.random();

    if (roll < 0.42) {
      // 1980s dual-tone data-bus chatter alternating 516 Hz <-> 844 Hz
      const count = 5 + Math.floor(Math.random() * 3);
      for (let i = 0; i < count; i++) {
        const freq = i % 2 === 0 ? 516 : 844;
        this._playTone(freq, now + i * 0.062, 0.052, 0.032, 'sine');
      }
    } else if (roll < 0.78) {
      // Crisp 1638 Hz radar/sonar ping + softer 1178 Hz echo
      this._playTone(1638, now, 0.14, 0.042, 'sine');
      this._playTone(1178, now + 0.19, 0.1, 0.018, 'sine');
    } else {
      // High-band telemetry trill
      const seq = [2531, 2777, 3850];
      for (let i = 0; i < seq.length; i++) {
        this._playTone(seq[i], now + i * 0.048, 0.04, 0.016, 'triangle');
      }
    }
  }

  _triggerWeaponsDeploy(armed) {
    const now = this.ctx.currentTime + 0.01;
    if (armed) {
      const burst = [950, 1310, 1720, 2280, 2780, 3460, 2780, 1638];
      for (let i = 0; i < burst.length; i++) {
        this._playTone(burst[i], now + i * 0.042, 0.038, 0.045, 'triangle');
      }
      this._playTone(1638, now + burst.length * 0.042, 0.16, 0.065, 'sine');
    } else {
      const stow = [1638, 1180, 844];
      for (let i = 0; i < stow.length; i++) {
        this._playTone(stow[i], now + i * 0.052, 0.045, 0.036, 'sine');
      }
    }
  }

  _triggerGearServo(gearDown) {
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.01;

    const osc = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    const startFreq = gearDown ? 180 : 105;
    const endFreq = gearDown ? 105 : 180;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.45);

    lpf.type = 'lowpass';
    lpf.frequency.value = 360;
    lpf.Q.value = 1.4;

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.055, now + 0.03);
    env.gain.setValueAtTime(0.05, now + 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

    osc.connect(lpf);
    lpf.connect(env);
    env.connect(this._nodes.avionicsBus);

    osc.onended = () => {
      osc.disconnect();
      lpf.disconnect();
      env.disconnect();
    };

    osc.start(now);
    osc.stop(now + 0.47);

    // Cabin mechanical lock thud at end of travel
    this._playTone(75, now + 0.42, 0.09, 0.08, 'sine', 52);
  }

  _triggerBoostEmptyWarning() {
    const now = this.ctx.currentTime + 0.01;
    const notes = [844, 516, 516];
    for (let i = 0; i < notes.length; i++) {
      this._playTone(notes[i], now + i * 0.09, 0.07, 0.048, 'triangle');
    }
  }

  _triggerBoostReadyChime() {
    const now = this.ctx.currentTime + 0.01;
    const notes = [844, 1180, 1638];
    for (let i = 0; i < notes.length; i++) {
      this._playTone(notes[i], now + i * 0.075, 0.09, 0.042, 'sine');
    }
  }

  _triggerTurboIgnition() {
    const now = this.ctx.currentTime + 0.005;
    this._playTone(90, now, 0.18, 0.14, 'sine', 48);
  }

  _triggerGearLockWarning() {
    const now = this.ctx.currentTime + 0.01;
    this._playTone(516, now, 0.065, 0.045, 'triangle');
    this._playTone(420, now + 0.085, 0.065, 0.045, 'triangle');
  }

  /**
   * 1980s electronic terminal character chirp (5-step square-wave micro-arpeggio).
   * Works both in-flight (via sfxBus) and on the menu screen (via a lightweight
   * dedicated UI AudioContext so suspended helicopter loops stay silent).
   * @param {string} [char='a'] - Character being revealed; whitespace is silent.
   * @param {number} [volume=0.08] - Peak gain (6–9.5 kHz is perceptually loud).
   */
  playTypingChar(char = 'a', volume = 0.08) {
    if (this.muted) return;
    if (char && /\s/.test(char)) return;

    let ctx = null;
    let destination = null;

    if (this.ready && this.ctx && this.ctx.state === 'running' && this._nodes && this._nodes.sfxBus) {
      ctx = this.ctx;
      destination = this._nodes.sfxBus;
    } else {
      const AudioCtx =
        typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      if (!AudioCtx) return;
      if (!this._uiCtx) {
        try {
          this._uiCtx = new AudioCtx();
        } catch {
          return;
        }
      }
      if (this._uiCtx.state === 'suspended') {
        this._uiCtx.resume().catch(() => {});
        return;
      }
      if (this._uiCtx.state !== 'running') return;
      ctx = this._uiCtx;
      destination = this._uiCtx.destination;
    }

    const now = ctx.currentTime;
    // Throttle so rapid text reveals match the ~20 Hz cadence without stacking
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
    gain.connect(destination);

    osc.start(now);
    osc.stop(now + totalDur + 0.007);
  }

  /**
   * 1980s dual-tone avionics confirmation chirp on SAS <-> ACRO flight mode transition.
   * Routed through sfxBus so it is audible in both external and cockpit views when unmuted.
   */
  _triggerFlightModeChime(isAcro) {
    if (!this.ready || this.muted || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime + 0.005;
    const sfxBus = this._nodes.sfxBus;
    if (isAcro) {
      // Crisp ascending fifth chirp for ACRO 6-DOF unlock
      this._playTone(988, now, 0.055, 0.085, 'triangle', null, sfxBus);
      this._playTone(1480, now + 0.065, 0.1, 0.1, 'triangle', null, sfxBus);
    } else {
      // Stabilizing descending fifth chime for SAS engagement
      this._playTone(1318, now, 0.055, 0.075, 'sine', null, sfxBus);
      this._playTone(880, now + 0.068, 0.095, 0.085, 'sine', null, sfxBus);
    }
  }

  update(dt, state, input) {
    if (!state) return;

    const gLoad = typeof state.gLoad === 'number' && Number.isFinite(state.gLoad) ? state.gLoad : 1.0;
    const inverted = Boolean(state.inverted);
    const inGroundEffect = Boolean(state.inGroundEffect);
    const flightMode = state.flightMode || 'sas';
    const av = state.angularVelocity;
    const angSpeed = av
      ? typeof av.length === 'function'
        ? av.length()
        : Math.hypot(av.x || 0, av.y || 0, av.z || 0)
      : 0;
    const speed = typeof state.speed === 'number' && Number.isFinite(state.speed) ? Math.max(0, state.speed) : 0;

    if (!this.initializedFlags) {
      this.initializedFlags = true;
      this.prevWeaponsOut = Boolean(state.weaponsOut);
      this.prevGearDown = Boolean(state.gearDown);
      this.prevTurboFuel = typeof state.turboFuel === 'number' ? state.turboFuel : 1.0;
      this.prevRefueling = Boolean(state.refueling);
      this.prevTurbo = Boolean(state.turbo);
      this.prevTurboBlockedByGear = Boolean(state.turboBlockedByGear);
      this.prevFlightMode = flightMode;
    }

    const clampedDt = clamp(dt || 0, 0, 0.05);

    // Smooth turbojet spool-up (fast) & spool-down (dramatic turbine decay)
    const jetRate = state.turbo ? 6.5 : 1.55;
    const jetTarget = state.turbo ? 1.0 : 0.0;
    this.jetLevel += (jetTarget - this.jetLevel) * (1 - Math.exp(-jetRate * clampedDt));

    if (!this.ready || !this.ctx || !this._nodes || this.ctx.state !== 'running') {
      this.prevWeaponsOut = Boolean(state.weaponsOut);
      this.prevGearDown = Boolean(state.gearDown);
      this.prevTurboFuel = typeof state.turboFuel === 'number' ? state.turboFuel : 1.0;
      this.prevRefueling = Boolean(state.refueling);
      this.prevTurbo = Boolean(state.turbo);
      this.prevTurboBlockedByGear = Boolean(state.turboBlockedByGear);
      this.prevFlightMode = flightMode;
      return;
    }

    const now = this.ctx.currentTime;
    const rpm = Math.max(0, state.rotorRpm || 0);

    // 6-DOF aerodynamic & rotor-load modulation scalars (zero-allocation)
    const gStress = clamp(Math.abs(gLoad - 1.0) / 3.2, 0, 1.35);
    const angStress = clamp(angSpeed / 2.8, 0, 1.15);
    const maneuverLoad = clamp(gStress * 0.75 + angStress * 0.45, 0, 1.4);
    const unloadAmount =
      gLoad < 0.35 || inverted
        ? clamp(Math.max(inverted ? 0.75 : 0, (0.35 - gLoad) / 0.55), 0, 1)
        : 0;
    const bladeThumpLoad = maneuverLoad * (1 - unloadAmount * 0.85);
    const speedRatio = clamp(speed / CRUISE_MAX_SPEED_MPS, 0, 2.35);
    const diveExcess = clamp((speed - CRUISE_MAX_SPEED_MPS) / 80, 0, 1.05);

    // Realistic helicopter steep pull-up / high-collective / BVI disc-loading acoustic surge
    const verticalInput = input && input.vertical > 0 ? input.vertical : 0;
    const thrustInput = input && input.thrust > 0 ? input.thrust : 0;
    const posCollective = clamp(
      Math.max(verticalInput, typeof state.collective === 'number' ? state.collective : 0),
      0,
      1.0
    );
    const climbFactor = clamp((typeof state.vsiMps === 'number' ? state.vsiMps : 0) / 14, 0, 1.15);
    const posGStress = clamp((gLoad - 1.0) / 2.2, 0, 1.35);
    const noseUpFlare =
      clamp((typeof state.pitch === 'number' ? state.pitch : 0) / 0.45, 0, 1.0) *
      clamp(speed / 28, 0, 1.0);
    const pullUpLoad =
      clamp(
        posCollective * 0.65 + climbFactor * 0.42 + posGStress * 0.72 + noseUpFlare * 0.48,
        0,
        1.45
      ) *
      (1 - unloadAmount * 0.85);

    // Keep 2/rev & 4/rev blade-pass slap LFOs synced to rotor RPM in both External and Cockpit views
    if (!this.muted) {
      const bladePassHz = Math.max(0.5, (rpm / 60) * 2) * (1 + unloadAmount * 0.05);
      this._nodes.bladeLfo1.frequency.setTargetAtTime(bladePassHz, now, 0.04);
      this._nodes.bladeLfo2.frequency.setTargetAtTime(bladePassHz * 2, now, 0.04);
    }

    // Volumetric Lair cavern wind ambience (active before takeoff in External & Cockpit views)
    if (this._lairLoaded && this._nodes.lairAmbienceGain) {
      const targetLairGain = this._computeLairTargetGain(state);
      if (Math.abs(targetLairGain - this._lastLairGain) > 0.004) {
        this._lastLairGain = targetLairGain;
        this._nodes.lairAmbienceGain.gain.setTargetAtTime(
          targetLairGain,
          now,
          targetLairGain > 0 ? 0.18 : 0.28
        );
      }
    }

    // Iconic Airwolf afterburner engagement, landing gear cycle & Flight Mode chimes (External & Cockpit)
    if (!this.muted) {
      if (!this.prevTurbo && state.turbo) {
        this._startAfterburnerEngage();
      } else if (this.prevTurbo && !state.turbo) {
        this._stopAfterburnerEngage(0.16);
      }
      if (state.gearDown !== this.prevGearDown) {
        this._startGearCycle(Boolean(state.gearDown));
      }
      if (flightMode !== this.prevFlightMode) {
        if (flightMode === 'acro') {
          this._triggerFlightModeChime(true);
        } else if (flightMode === 'sas') {
          this._triggerFlightModeChime(false);
        }
      }
    }

    // External view Bell 222A rotor/turbine hover loop (fades cleanly across Tab views & pad idle)
    if (this._extLoaded && this._extSource && this._nodes.externalHoverGain) {
      if (this.muted || this.interiorActive) {
        if (this._lastExtGain !== 0) {
          this._lastExtGain = 0;
          this._nodes.externalHoverGain.gain.setTargetAtTime(0, now, 0.07);
        }
      } else {
        const rpmRatio = clamp(rpm / NOMINAL_ROTOR_RPM, 0, 1.15);
        const rpmEnvelope = clamp(rpm / 180, 0, 1);
        const collectiveLoad = clamp(posCollective * 0.85 + thrustInput * 0.3, 0, 1.15);

        const targetExtRate = clamp(
          0.42 +
            0.58 * rpmRatio +
            collectiveLoad * 0.045 +
            pullUpLoad * 0.085 +
            bladeThumpLoad * 0.065 +
            diveExcess * 0.04 -
            unloadAmount * 0.065,
          0.35,
          1.28
        );
        const targetExtGain =
          state.inLair && state.landed
            ? 0.3 * rpmEnvelope
            : clamp(
                (0.62 +
                  collectiveLoad * 0.14 +
                  pullUpLoad * 0.24 +
                  speedRatio * 0.05 +
                  diveExcess * 0.06 +
                  bladeThumpLoad * 0.14 +
                  (inGroundEffect ? 0.06 : 0) -
                  unloadAmount * 0.16) *
                  (state.turbo ? 0.82 : 1.0),
                0,
                1.12
              ) * rpmEnvelope;
        const targetExtShelfGain = clamp(
          Math.max(inGroundEffect ? 4.5 : 0, pullUpLoad * 5.8 + bladeThumpLoad * 1.8) -
            unloadAmount * 3.0,
          -4.0,
          8.0
        );
        const targetExtLpfFreq = clamp(
          10500 + pullUpLoad * 5500 + bladeThumpLoad * 3800 + diveExcess * 2500 - unloadAmount * 1500,
          4500,
          18500
        );
        const targetExtLpfQ = clamp(0.7 + pullUpLoad * 0.55 + bladeThumpLoad * 0.35 - unloadAmount * 0.15, 0.5, 1.75);
        const extSlapMod =
          clamp(0.015 + pullUpLoad * 0.22 + bladeThumpLoad * 0.14, 0, 0.38) *
          (1 - unloadAmount * 0.85) *
          rpmEnvelope;

        if (Math.abs(targetExtGain - this._lastExtGain) > 0.005) {
          this._lastExtGain = targetExtGain;
          this._nodes.externalHoverGain.gain.setTargetAtTime(targetExtGain, now, 0.08);
        }
        if (Math.abs(targetExtRate - this._lastExtRate) > 0.004) {
          this._lastExtRate = targetExtRate;
          this._extSource.playbackRate.setTargetAtTime(targetExtRate, now, 0.06);
        }
        if (this._nodes.extBladeModGain1 && this._nodes.extBladeModGain2) {
          this._nodes.extBladeModGain1.gain.setTargetAtTime(extSlapMod, now, 0.06);
          this._nodes.extBladeModGain2.gain.setTargetAtTime(extSlapMod * 0.38, now, 0.06);
        }
        if (
          this._nodes.externalHoverLowShelf &&
          Math.abs(targetExtShelfGain - this._lastExtShelfGain) > 0.1
        ) {
          this._lastExtShelfGain = targetExtShelfGain;
          this._nodes.externalHoverLowShelf.gain.setTargetAtTime(targetExtShelfGain, now, 0.08);
        }
        if (
          this._nodes.externalHoverLPF &&
          Math.abs(targetExtLpfFreq - this._lastExtLpfFreq) > 40
        ) {
          this._lastExtLpfFreq = targetExtLpfFreq;
          this._nodes.externalHoverLPF.frequency.setTargetAtTime(targetExtLpfFreq, now, 0.08);
          this._nodes.externalHoverLPF.Q.setTargetAtTime(targetExtLpfQ, now, 0.08);
        }
      }
    }

    // Skip silent continuous audio param scheduling when in External view or muted
    if (this.interiorActive && !this.muted) {
      this._paramAccum += clampedDt;
      if (this._forceParamSync || this._paramAccum >= 1 / 30) {
        this._paramAccum = 0;
        this._forceParamSync = false;

        const tau = 0.03;
        const nodes = this._nodes;
        const rpmRatio = clamp(rpm / NOMINAL_ROTOR_RPM, 0, 1.15);
        const rpmEnvelope = clamp(rpm / 180, 0, 1);
        const bladePassHz = Math.max(0.5, (rpm / 60) * 2) * (1 + unloadAmount * 0.05);

        const collectiveLoad = clamp(posCollective * 0.85 + thrustInput * 0.3, 0, 1.15);

        // IGE low-end warmth / pull-up rotor load / negative-G lightness on cabin shelf
        const cabinShelfDb = clamp(
          (inGroundEffect ? 7.0 : 3.5) + pullUpLoad * 3.2 - unloadAmount * 4.0,
          -1.5,
          9.5
        );
        nodes.cabinLowShelf.gain.setTargetAtTime(cabinShelfDb, now, tau);

        // High-speed dive & maneuver airflow rush (active in both sample & synth paths)
        nodes.airflowBPF.frequency.setTargetAtTime(
          260 + speedRatio * 280 + diveExcess * 380 + (maneuverLoad + pullUpLoad * 0.5) * 260,
          now,
          tau
        );
        const airBase = this._sampleLoaded ? 0.005 : 0.03;
        const airGain = clamp(
          (airBase + speedRatio * 0.045 + diveExcess * 0.085 + (maneuverLoad + pullUpLoad * 0.45) * 0.055) *
            (0.25 + 0.75 * rpmEnvelope),
          0,
          0.32
        );
        nodes.airflowGain.gain.setTargetAtTime(airGain, now, tau);

        if (this._sampleLoaded && this._sampleSource) {
          this._sampleSource.playbackRate.setTargetAtTime(
            clamp(
              0.45 +
                0.55 * rpmRatio +
                pullUpLoad * 0.065 +
                bladeThumpLoad * 0.055 +
                diveExcess * 0.03 +
                unloadAmount * 0.045,
              0.35,
              1.24
            ),
            now,
            tau
          );
          nodes.cockpitSampleGain.gain.setTargetAtTime(
            clamp(
              (0.86 + collectiveLoad * 0.12 + pullUpLoad * 0.22 + speedRatio * 0.045 + bladeThumpLoad * 0.12) *
                (1 - unloadAmount * 0.14) *
                rpmEnvelope,
              0,
              1.28
            ),
            now,
            tau
          );
          const sampleSlapMod =
            clamp(0.015 + pullUpLoad * 0.18 + bladeThumpLoad * 0.16, 0, 0.36) *
            (1 - unloadAmount) *
            rpmEnvelope;
          nodes.sampleBladeModGain1.gain.setTargetAtTime(sampleSlapMod, now, tau);
          nodes.sampleBladeModGain2.gain.setTargetAtTime(sampleSlapMod * 0.38, now, tau);

          const sampleShelfDb = clamp(
            Math.max(inGroundEffect ? 4.2 : 0, pullUpLoad * 4.8 + bladeThumpLoad * 1.6) -
              unloadAmount * 4.5,
            -4.5,
            7.2
          );
          nodes.cockpitSampleLowShelf.gain.setTargetAtTime(sampleShelfDb, now, tau);

          nodes.cockpitSampleLPF.frequency.setTargetAtTime(
            clamp(
              9200 + pullUpLoad * 5200 + bladeThumpLoad * 4200 + diveExcess * 2500 - unloadAmount * 1400,
              3500,
              18500
            ),
            now,
            tau
          );
          nodes.cockpitSampleLPF.Q.setTargetAtTime(
            clamp(0.7 + pullUpLoad * 0.55 + bladeThumpLoad * 0.65 - unloadAmount * 0.15, 0.5, 1.9),
            now,
            tau
          );
        } else {
          // Layer 1 updates
          nodes.rotorLPF.frequency.setTargetAtTime(
            clamp(
              85 +
                rpmRatio * 125 +
                collectiveLoad * 35 +
                bladeThumpLoad * 115 +
                diveExcess * 35 -
                unloadAmount * 25,
              65,
              460
            ),
            now,
            tau
          );
          nodes.rotorLPF.Q.setTargetAtTime(
            clamp(2.2 + bladeThumpLoad * 0.85 - unloadAmount * 0.9, 1.0, 3.6),
            now,
            tau
          );
          const thumpBase =
            (0.24 + collectiveLoad * 0.05 + bladeThumpLoad * 0.09 + (inGroundEffect ? 0.06 : 0)) *
            (1 - unloadAmount * 0.58) *
            rpmEnvelope;
          const thumpMod1 =
            (0.17 + collectiveLoad * 0.06 + bladeThumpLoad * 0.14) *
            (1 - unloadAmount * 0.72) *
            rpmEnvelope;
          nodes.rotorThumpVca.gain.setTargetAtTime(thumpBase, now, tau);
          nodes.bladeModGain1.gain.setTargetAtTime(thumpMod1, now, tau);
          nodes.bladeModGain2.gain.setTargetAtTime(thumpMod1 * 0.35, now, tau);

          nodes.drumOsc.frequency.setTargetAtTime(
            Math.max(12, 58.6 * rpmRatio * (1 + unloadAmount * 0.05)),
            now,
            tau
          );
          nodes.drumVca.gain.setTargetAtTime(
            (0.2 + (inGroundEffect ? 0.05 : 0) + bladeThumpLoad * 0.05) *
              (1 - unloadAmount * 0.6) *
              rpmEnvelope,
            now,
            tau
          );
          nodes.drumModGain.gain.setTargetAtTime(
            (0.05 + bladeThumpLoad * 0.04) * (1 - unloadAmount * 0.7) * rpmEnvelope,
            now,
            tau
          );

          const modePitchScale = 1 + unloadAmount * 0.05;
          nodes.mode145Osc.frequency.setTargetAtTime(
            Math.max(20, 145 * rpmRatio * modePitchScale),
            now,
            tau
          );
          nodes.mode179Osc.frequency.setTargetAtTime(
            Math.max(24, 179 * rpmRatio * modePitchScale),
            now,
            tau
          );
          nodes.mode249Osc.frequency.setTargetAtTime(
            Math.max(30, 249 * rpmRatio * modePitchScale),
            now,
            tau
          );
          nodes.modesGain.gain.setTargetAtTime(
            (0.085 + unloadAmount * 0.015) * rpmEnvelope,
            now,
            tau
          );

          // Layer 2 updates
          const turbineScale = (0.45 + 0.55 * rpmRatio) * (1 + unloadAmount * 0.035);
          nodes.gearboxOscA.frequency.setTargetAtTime(519 * turbineScale, now, tau);
          nodes.gearboxOscB.frequency.setTargetAtTime(523 * turbineScale, now, tau);
          nodes.gearboxBPF.frequency.setTargetAtTime(520 * turbineScale, now, tau);
          nodes.gearboxGain.gain.setTargetAtTime(0.065 * rpmEnvelope, now, tau);

          const invScale = (0.52 + 0.48 * rpmRatio) * (1 + unloadAmount * 0.03);
          nodes.invOscA.frequency.setTargetAtTime(2775 * invScale, now, tau);
          nodes.invOscB.frequency.setTargetAtTime(2783 * invScale, now, tau);
          nodes.invGain.gain.setTargetAtTime(0.012 * rpmEnvelope, now, tau);
        }

        // Layer 3 updates (300 mph supersonic turbojet)
        const jl = this.jetLevel;
        nodes.jetOscA.frequency.setTargetAtTime(620 + jl * 1240, now, tau);
        nodes.jetOscB.frequency.setTargetAtTime(1040 + jl * 1880, now, tau);
        nodes.jetWhineGain.gain.setTargetAtTime(jl * 0.048, now, tau);

        nodes.jetRoarBPF.frequency.setTargetAtTime(240 + jl * 920, now, tau);
        nodes.jetRoarGain.gain.setTargetAtTime(jl * 0.24, now, tau);

        nodes.jetSubLPF.frequency.setTargetAtTime(110 + jl * 80, now, tau);
        nodes.jetSubGain.gain.setTargetAtTime(jl * 0.28, now, tau);
      }

      // Layer 4: Event-driven tactical edge triggers (only audible in cockpit view)
      if (state.weaponsOut !== this.prevWeaponsOut) {
        this._triggerWeaponsDeploy(Boolean(state.weaponsOut));
      }
      if (this.prevTurboFuel > 0 && state.turboFuel <= 0) {
        this._triggerBoostEmptyWarning();
      }
      if (this.prevRefueling && !state.refueling && state.turboFuel >= 0.995) {
        this._triggerBoostReadyChime();
      }
      if (!this.prevTurboBlockedByGear && state.turboBlockedByGear) {
        this._triggerGearLockWarning();
      }

      // Ambient periodic 1980s avionics computer chatter
      if (state.engineRunning && rpm > 200) {
        this.nextAmbientTimer -= clampedDt;
        if (this.nextAmbientTimer <= 0) {
          this._triggerAmbientTelemetry();
          this.nextAmbientTimer = 5.5 + Math.random() * 6.0;
        }
      }
    }

    this.prevWeaponsOut = Boolean(state.weaponsOut);
    this.prevGearDown = Boolean(state.gearDown);
    this.prevTurboFuel = typeof state.turboFuel === 'number' ? state.turboFuel : 1.0;
    this.prevRefueling = Boolean(state.refueling);
    this.prevTurbo = Boolean(state.turbo);
    this.prevTurboBlockedByGear = Boolean(state.turboBlockedByGear);
    this.prevFlightMode = flightMode;
  }

  dispose() {
    for (const src of this._sources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    if (this._activeAfterburner) {
      try {
        this._activeAfterburner.src.stop();
        this._activeAfterburner.src.disconnect();
        this._activeAfterburner.gain.disconnect();
      } catch {
        // Ignore already-stopped node
      }
      this._activeAfterburner = null;
    }
    this._afterburnerAudioBuffer = null;
    if (this._activeGearCycle) {
      try {
        this._activeGearCycle.src.stop();
        this._activeGearCycle.src.disconnect();
        this._activeGearCycle.gain.disconnect();
      } catch {
        // Ignore already-stopped node
      }
      this._activeGearCycle = null;
    }
    this._gearAudioBuffer = null;
    this._sources = [];
    this._nodes = null;
    this._sampleSource = null;
    this._sampleLoaded = false;
    this._lairSource = null;
    this._lairLoaded = false;
    this._lastLairGain = -1;
    this._extSource = null;
    this._extLoaded = false;
    this._lastExtGain = -1;
    this._lastExtRate = -1;
    this._lastExtShelfGain = -999;
    this._lastExtLpfFreq = -1;
    this._rocketAudioBuffers = [null, null, null];
    this._rocketIndex = 0;
    if (this._activeChaingun) {
      try {
        this._activeChaingun.src.stop();
        this._activeChaingun.src.disconnect();
        this._activeChaingun.gain.disconnect();
      } catch {
        // Ignore already-stopped node
      }
      this._activeChaingun = null;
    }
    this._chaingunAudioBuffers = [null, null, null, null];
    this._chaingunIndex = 0;
    this._cannonFiring = false;
    this.initializedFlags = false;
    this.prevFlightMode = 'sas';
    this.ready = false;

    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }

    if (this._uiCtx) {
      try {
        this._uiCtx.close();
      } catch {
        // Ignore close errors
      }
      this._uiCtx = null;
    }
  }
}
