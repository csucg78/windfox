import { CRUISE_MAX_SPEED_MPS, NOMINAL_ROTOR_RPM } from '../core/constants.js';

const COCKPIT_LOOP_URL = './audio/cockpit_interior_loop.flac';
const LAIR_LOOP_URL = './audio/lair_ambience_loop.flac';
const EXTERNAL_LOOP_URL = './audio/external_hover_loop.flac';
const AFTERBURNER_URL = './audio/afterburner_engage.mp3';
const GEAR_CYCLE_URL = './audio/gear_cycle.mp3';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Bell 222A / Airwolf propulsion, cockpit acoustics, Lair ambience,
 * external hover loop, afterburner/gear SFX, and 6-DOF telemetry synth.
 */
export class HeliSynth {
  constructor(engine, combatSfx) {
    this.engine = engine;
    this.combatSfx = combatSfx;

    this.jetLevel = 0;
    this.nextAmbientTimer = 3.5;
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
    this._cabinBedSources = [];
    this._sampleSource = null;
    this._sampleLoaded = false;
    this._lairSource = null;
    this._lairLoaded = false;
    this._extSource = null;
    this._extLoaded = false;
    this._afterburnerBuffer = null;
    this._activeAfterburner = null;
    this._gearBuffer = null;
    this._activeGearCycle = null;

    this._lastLairGain = -1;
    this._lastExtGain = -1;
    this._lastExtRate = -1;
    this._lastExtShelfGain = -999;
    this._lastExtLpfFreq = -1;
    this._paramAccum = 0;
    this._forceParamSync = true;

    engine.onGraphBuilt((ctx, buses, noiseBuffers) => {
      this._buildSynthGraph(ctx, buses, noiseBuffers);
    });
  }

  prefetch() {
    this.engine.fetchBytes(COCKPIT_LOOP_URL);
    this.engine.fetchBytes(LAIR_LOOP_URL);
    this.engine.fetchBytes(EXTERNAL_LOOP_URL);
    this.engine.fetchBytes(AFTERBURNER_URL);
    this.engine.fetchBytes(GEAR_CYCLE_URL);
  }

  invalidateCachedParams() {
    this._lastLairGain = -1;
    this._lastExtGain = -1;
    this._lastExtRate = -1;
    this._lastExtShelfGain = -999;
    this._lastExtLpfFreq = -1;
    this._forceParamSync = true;
  }

  _buildSynthGraph(ctx, buses, { brownBuffer, pinkBuffer }) {
    const now = ctx.currentTime;

    const synthCabinBedGain = ctx.createGain();
    synthCabinBedGain.gain.setValueAtTime(1.0, now);
    synthCabinBedGain.connect(buses.cabinSum);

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
    cockpitSampleLPF.connect(buses.interiorGain);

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

    buses.externalHoverGain.connect(externalHoverVca);
    externalHoverVca.connect(externalHoverLowShelf);
    externalHoverLowShelf.connect(externalHoverLPF);
    externalHoverLPF.connect(buses.flightMasterGain);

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
    airflowGain.connect(buses.cabinSum);

    // Layer 3: 300 MPH supersonic turbojet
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
    jetWhineGain.connect(buses.cabinSum);

    const jetRoarBPF = ctx.createBiquadFilter();
    jetRoarBPF.type = 'bandpass';
    jetRoarBPF.frequency.value = 240;
    jetRoarBPF.Q.value = 1.0;
    const jetRoarGain = ctx.createGain();
    jetRoarGain.gain.setValueAtTime(0, now);
    pinkSrcJet.connect(jetRoarBPF);
    jetRoarBPF.connect(jetRoarGain);
    jetRoarGain.connect(buses.cabinSum);

    const jetSubLPF = ctx.createBiquadFilter();
    jetSubLPF.type = 'lowpass';
    jetSubLPF.frequency.value = 110;
    jetSubLPF.Q.value = 0.9;
    const jetSubGain = ctx.createGain();
    jetSubGain.gain.setValueAtTime(0, now);
    brownSrcJet.connect(jetSubLPF);
    jetSubLPF.connect(jetSubGain);
    jetSubGain.connect(buses.cabinSum);

    // Track procedural fallback cabin bed oscillators separately so we can stop them once FLAC attaches
    this._cabinBedSources = [
      brownSrcRotor,
      drumOsc,
      mode145Osc,
      mode179Osc,
      mode249Osc,
      gearboxOscA,
      gearboxOscB,
      invOscA,
      invOscB,
    ];
    this._sources = [
      ...this._cabinBedSources,
      brownSrcJet,
      pinkSrcAirflow,
      pinkSrcJet,
      bladeLfo1,
      bladeLfo2,
      jetOscA,
      jetOscB,
    ];
    for (let i = 0; i < this._sources.length; i++) {
      this._sources[i].start(now);
    }

    this._nodes = {
      synthCabinBedGain,
      cockpitSampleGain,
      cockpitSampleVca,
      cockpitSampleLowShelf,
      cockpitSampleLPF,
      sampleBladeModGain1,
      sampleBladeModGain2,
      externalHoverVca,
      externalHoverLowShelf,
      externalHoverLPF,
      extBladeModGain1,
      extBladeModGain2,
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

    this._attachLoopingSample(ctx, COCKPIT_LOOP_URL, cockpitSampleGain, (src, tNow) => {
      this._sampleSource = src;
      this._sampleLoaded = true;
      this._forceParamSync = true;
      synthCabinBedGain.gain.setTargetAtTime(0, tNow, 0.08);
      cockpitSampleGain.gain.setTargetAtTime(0.92, tNow, 0.08);
      // Stop unused procedural cabin-bed oscillators after crossfade to save CPU
      const stopTime = tNow + 0.45;
      for (let i = 0; i < this._cabinBedSources.length; i++) {
        try {
          this._cabinBedSources[i].stop(stopTime);
        } catch {
          // Ignore already stopped
        }
      }
      this._cabinBedSources = [];
    });

    this._attachLoopingSample(ctx, LAIR_LOOP_URL, buses.lairAmbienceGain, (src) => {
      this._lairSource = src;
      this._lairLoaded = true;
      this._lastLairGain = -1;
    });

    this._attachLoopingSample(ctx, EXTERNAL_LOOP_URL, buses.externalHoverGain, (src) => {
      this._extSource = src;
      this._extLoaded = true;
      this.invalidateCachedParams();
    });

    this._decodeOneShot(ctx, AFTERBURNER_URL, (decoded) => {
      this._afterburnerBuffer = decoded;
    });
    this._decodeOneShot(ctx, GEAR_CYCLE_URL, (decoded) => {
      this._gearBuffer = decoded;
    });
  }

  async _attachLoopingSample(ctx, url, targetGainNode, onAttached) {
    try {
      const arrayBuf = await this.engine.fetchBytes(url);
      if (!arrayBuf || this.engine.ctx !== ctx || !this._nodes) return;
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (this.engine.ctx !== ctx || !this._nodes) return;
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.loop = true;
      src.connect(targetGainNode);
      src.start(ctx.currentTime);
      this._sources.push(src);
      onAttached(src, ctx.currentTime);
    } catch {
      // Keep procedural/silent fallback active
    }
  }

  async _decodeOneShot(ctx, url, onDecoded) {
    try {
      const arrayBuf = await this.engine.fetchBytes(url);
      if (!arrayBuf || this.engine.ctx !== ctx) return;
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (this.engine.ctx !== ctx) return;
      onDecoded(decoded);
    } catch {
      // Keep synth fallback active
    }
  }

  _startAfterburnerEngage() {
    if (!this.engine.isRunning || this.engine.muted) return;
    this.stopAfterburnerEngage(0.05);

    if (!this._afterburnerBuffer) {
      const now = this.engine.ctx.currentTime + 0.005;
      this.engine.playTone(90, now, 0.18, 0.14, 'sine', 48, this.engine.buses.sfxBus);
      return;
    }

    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._afterburnerBuffer;
    const gain = ctx.createGain();
    const peak = this.engine.interiorActive ? 0.78 : 0.96;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    src.connect(gain);
    gain.connect(this.engine.buses.sfxBus);

    const activeRef = { src, gain };
    this._activeAfterburner = activeRef;
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      if (this._activeAfterburner === activeRef) this._activeAfterburner = null;
    };
    src.start(now);
  }

  stopAfterburnerEngage(fadeTau = 0.16) {
    const active = this._activeAfterburner;
    if (!active || !this.engine.ctx) return;
    this._activeAfterburner = null;
    const now = this.engine.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 4.5);
    } catch {
      // Ignore
    }
  }

  _startGearCycle(gearDown) {
    if (!this.engine.isRunning || this.engine.muted) return;
    this.stopGearCycle(0.025);

    if (!this._gearBuffer) {
      this._triggerGearServo(gearDown);
      return;
    }

    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.002;
    const src = ctx.createBufferSource();
    src.buffer = this._gearBuffer;
    const gain = ctx.createGain();
    const peak = this.engine.interiorActive ? 0.72 : 0.85;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    src.connect(gain);
    gain.connect(this.engine.buses.sfxBus);

    const activeRef = { src, gain };
    this._activeGearCycle = activeRef;
    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      if (this._activeGearCycle === activeRef) this._activeGearCycle = null;
    };
    src.start(now);
  }

  stopGearCycle(fadeTau = 0.04) {
    const active = this._activeGearCycle;
    if (!active || !this.engine.ctx) return;
    this._activeGearCycle = null;
    const now = this.engine.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, fadeTau);
      active.src.stop(now + fadeTau * 4.5);
    } catch {
      // Ignore
    }
  }

  _triggerGearServo(gearDown) {
    const ctx = this.engine.ctx;
    const now = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(gearDown ? 180 : 105, now);
    osc.frequency.exponentialRampToValueAtTime(gearDown ? 105 : 180, now + 0.45);

    lpf.type = 'lowpass';
    lpf.frequency.value = 360;
    lpf.Q.value = 1.4;

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.055, now + 0.03);
    env.gain.setValueAtTime(0.05, now + 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

    osc.connect(lpf);
    lpf.connect(env);
    env.connect(this.engine.buses.sfxBus);
    osc.onended = () => {
      osc.disconnect();
      lpf.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.47);
    this.engine.playTone(75, now + 0.42, 0.09, 0.08, 'sine', 52, this.engine.buses.sfxBus);
  }

  _triggerAmbientTelemetry() {
    const now = this.engine.ctx.currentTime + 0.01;
    const roll = Math.random();
    if (roll < 0.42) {
      const count = 5 + Math.floor(Math.random() * 3);
      for (let i = 0; i < count; i++) {
        this.engine.playTone(i % 2 === 0 ? 516 : 844, now + i * 0.062, 0.052, 0.032, 'sine');
      }
    } else if (roll < 0.78) {
      this.engine.playTone(1638, now, 0.14, 0.042, 'sine');
      this.engine.playTone(1178, now + 0.19, 0.1, 0.018, 'sine');
    } else {
      const seq = [2531, 2777, 3850];
      for (let i = 0; i < seq.length; i++) {
        this.engine.playTone(seq[i], now + i * 0.048, 0.04, 0.016, 'triangle');
      }
    }
  }

  _triggerWeaponsDeploy(armed) {
    const now = this.engine.ctx.currentTime + 0.01;
    if (armed) {
      const burst = [950, 1310, 1720, 2280, 2780, 3460, 2780, 1638];
      for (let i = 0; i < burst.length; i++) {
        this.engine.playTone(burst[i], now + i * 0.042, 0.038, 0.045, 'triangle');
      }
      this.engine.playTone(1638, now + burst.length * 0.042, 0.16, 0.065, 'sine');
    } else {
      const stow = [1638, 1180, 844];
      for (let i = 0; i < stow.length; i++) {
        this.engine.playTone(stow[i], now + i * 0.052, 0.045, 0.036, 'sine');
      }
    }
  }

  _computeLairTargetGain(state) {
    if (this.engine.muted || !this.engine.flightActive || !state || !state.inLair) return 0;
    const y = state.position ? state.position.y : 0;
    const heightFade = clamp(1 - (y - 14) / 34, 0, 1);
    return (this.engine.interiorActive ? 0.42 : 0.72) * heightFade;
  }

  update(dt, state, input) {
    if (!state) return;

    const gLoad =
      typeof state.gLoad === 'number' && Number.isFinite(state.gLoad) ? state.gLoad : 1.0;
    const inverted = Boolean(state.inverted);
    const inGroundEffect = Boolean(state.inGroundEffect);
    const flightMode = state.flightMode || 'sas';
    const av = state.angularVelocity;
    const angSpeed = av
      ? typeof av.length === 'function'
        ? av.length()
        : Math.hypot(av.x || 0, av.y || 0, av.z || 0)
      : 0;
    const speed =
      typeof state.speed === 'number' && Number.isFinite(state.speed)
        ? Math.max(0, state.speed)
        : 0;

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
    const jetRate = state.turbo ? 6.5 : 1.55;
    const jetTarget = state.turbo ? 1.0 : 0.0;
    this.jetLevel += (jetTarget - this.jetLevel) * (1 - Math.exp(-jetRate * clampedDt));

    if (!this.engine.isRunning || !this._nodes || !this.engine.flightActive) {
      this._syncPrevFlags(state, flightMode);
      return;
    }

    const now = this.engine.ctx.currentTime;
    const nodes = this._nodes;
    const buses = this.engine.buses;
    const rpm = Math.max(0, state.rotorRpm || 0);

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

    if (!this.engine.muted) {
      const bladePassHz = Math.max(0.5, (rpm / 60) * 2) * (1 + unloadAmount * 0.05);
      nodes.bladeLfo1.frequency.setTargetAtTime(bladePassHz, now, 0.04);
      nodes.bladeLfo2.frequency.setTargetAtTime(bladePassHz * 2, now, 0.04);
    }

    if (this._lairLoaded) {
      const targetLairGain = this._computeLairTargetGain(state);
      if (Math.abs(targetLairGain - this._lastLairGain) > 0.004) {
        this._lastLairGain = targetLairGain;
        buses.lairAmbienceGain.gain.setTargetAtTime(
          targetLairGain,
          now,
          targetLairGain > 0 ? 0.18 : 0.28
        );
      }
    }

    if (!this.engine.muted) {
      if (!this.prevTurbo && state.turbo) {
        this._startAfterburnerEngage();
      } else if (this.prevTurbo && !state.turbo) {
        this.stopAfterburnerEngage(0.16);
      }
      if (state.gearDown !== this.prevGearDown) {
        this._startGearCycle(Boolean(state.gearDown));
      }
      if (flightMode !== this.prevFlightMode) {
        if (flightMode === 'acro') this.combatSfx.playFlightModeChime(true);
        else if (flightMode === 'sas') this.combatSfx.playFlightModeChime(false);
      }
    }

    // External view hover loop
    if (this._extLoaded && this._extSource) {
      if (this.engine.muted || this.engine.interiorActive) {
        if (this._lastExtGain !== 0) {
          this._lastExtGain = 0;
          buses.externalHoverGain.gain.setTargetAtTime(0, now, 0.07);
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
          10500 +
            pullUpLoad * 5500 +
            bladeThumpLoad * 3800 +
            diveExcess * 2500 -
            unloadAmount * 1500,
          4500,
          18500
        );
        const targetExtLpfQ = clamp(
          0.7 + pullUpLoad * 0.55 + bladeThumpLoad * 0.35 - unloadAmount * 0.15,
          0.5,
          1.75
        );
        const extSlapMod =
          clamp(0.015 + pullUpLoad * 0.22 + bladeThumpLoad * 0.14, 0, 0.38) *
          (1 - unloadAmount * 0.85) *
          rpmEnvelope;

        if (Math.abs(targetExtGain - this._lastExtGain) > 0.005) {
          this._lastExtGain = targetExtGain;
          buses.externalHoverGain.gain.setTargetAtTime(targetExtGain, now, 0.08);
        }
        if (Math.abs(targetExtRate - this._lastExtRate) > 0.004) {
          this._lastExtRate = targetExtRate;
          this._extSource.playbackRate.setTargetAtTime(targetExtRate, now, 0.06);
        }
        nodes.extBladeModGain1.gain.setTargetAtTime(extSlapMod, now, 0.06);
        nodes.extBladeModGain2.gain.setTargetAtTime(extSlapMod * 0.38, now, 0.06);
        if (Math.abs(targetExtShelfGain - this._lastExtShelfGain) > 0.1) {
          this._lastExtShelfGain = targetExtShelfGain;
          nodes.externalHoverLowShelf.gain.setTargetAtTime(targetExtShelfGain, now, 0.08);
        }
        if (Math.abs(targetExtLpfFreq - this._lastExtLpfFreq) > 40) {
          this._lastExtLpfFreq = targetExtLpfFreq;
          nodes.externalHoverLPF.frequency.setTargetAtTime(targetExtLpfFreq, now, 0.08);
          nodes.externalHoverLPF.Q.setTargetAtTime(targetExtLpfQ, now, 0.08);
        }
      }
    }

    // Cockpit interior acoustics & avionics (throttled to 30 Hz)
    if (this.engine.interiorActive && !this.engine.muted) {
      this._paramAccum += clampedDt;
      if (this._forceParamSync || this._paramAccum >= 1 / 30) {
        this._paramAccum = 0;
        this._forceParamSync = false;

        const tau = 0.03;
        const rpmRatio = clamp(rpm / NOMINAL_ROTOR_RPM, 0, 1.15);
        const rpmEnvelope = clamp(rpm / 180, 0, 1);
        const collectiveLoad = clamp(posCollective * 0.85 + thrustInput * 0.3, 0, 1.15);

        const cabinShelfDb = clamp(
          (inGroundEffect ? 7.0 : 3.5) + pullUpLoad * 3.2 - unloadAmount * 4.0,
          -1.5,
          9.5
        );
        buses.cabinLowShelf.gain.setTargetAtTime(cabinShelfDb, now, tau);

        nodes.airflowBPF.frequency.setTargetAtTime(
          260 + speedRatio * 280 + diveExcess * 380 + (maneuverLoad + pullUpLoad * 0.5) * 260,
          now,
          tau
        );
        const airBase = this._sampleLoaded ? 0.005 : 0.03;
        const airGain = clamp(
          (airBase +
            speedRatio * 0.045 +
            diveExcess * 0.085 +
            (maneuverLoad + pullUpLoad * 0.45) * 0.055) *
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
              (0.86 +
                collectiveLoad * 0.12 +
                pullUpLoad * 0.22 +
                speedRatio * 0.045 +
                bladeThumpLoad * 0.12) *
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
              9200 +
                pullUpLoad * 5200 +
                bladeThumpLoad * 4200 +
                diveExcess * 2500 -
                unloadAmount * 1400,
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

        const jl = this.jetLevel;
        nodes.jetOscA.frequency.setTargetAtTime(620 + jl * 1240, now, tau);
        nodes.jetOscB.frequency.setTargetAtTime(1040 + jl * 1880, now, tau);
        nodes.jetWhineGain.gain.setTargetAtTime(jl * 0.048, now, tau);
        nodes.jetRoarBPF.frequency.setTargetAtTime(240 + jl * 920, now, tau);
        nodes.jetRoarGain.gain.setTargetAtTime(jl * 0.24, now, tau);
        nodes.jetSubLPF.frequency.setTargetAtTime(110 + jl * 80, now, tau);
        nodes.jetSubGain.gain.setTargetAtTime(jl * 0.28, now, tau);
      }

      if (state.weaponsOut !== this.prevWeaponsOut) {
        this._triggerWeaponsDeploy(Boolean(state.weaponsOut));
      }
      if (this.prevTurboFuel > 0 && state.turboFuel <= 0) {
        const t = now + 0.01;
        [844, 516, 516].forEach((f, i) =>
          this.engine.playTone(f, t + i * 0.09, 0.07, 0.048, 'triangle')
        );
      }
      if (this.prevRefueling && !state.refueling && state.turboFuel >= 0.995) {
        const t = now + 0.01;
        [844, 1180, 1638].forEach((f, i) =>
          this.engine.playTone(f, t + i * 0.075, 0.09, 0.042, 'sine')
        );
      }
      if (!this.prevTurboBlockedByGear && state.turboBlockedByGear) {
        const t = now + 0.01;
        this.engine.playTone(516, t, 0.065, 0.045, 'triangle');
        this.engine.playTone(420, t + 0.085, 0.065, 0.045, 'triangle');
      }

      if (state.engineRunning && rpm > 200) {
        this.nextAmbientTimer -= clampedDt;
        if (this.nextAmbientTimer <= 0) {
          this._triggerAmbientTelemetry();
          this.nextAmbientTimer = 5.5 + Math.random() * 6.0;
        }
      }
    }

    this._syncPrevFlags(state, flightMode);
  }

  _syncPrevFlags(state, flightMode) {
    this.prevWeaponsOut = Boolean(state.weaponsOut);
    this.prevGearDown = Boolean(state.gearDown);
    this.prevTurboFuel = typeof state.turboFuel === 'number' ? state.turboFuel : 1.0;
    this.prevRefueling = Boolean(state.refueling);
    this.prevTurbo = Boolean(state.turbo);
    this.prevTurboBlockedByGear = Boolean(state.turboBlockedByGear);
    this.prevFlightMode = flightMode;
  }

  dispose() {
    for (let i = 0; i < this._sources.length; i++) {
      try {
        this._sources[i].stop();
        this._sources[i].disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    this.stopAfterburnerEngage(0.01);
    this.stopGearCycle(0.01);
    this._sources = [];
    this._cabinBedSources = [];
    this._nodes = null;
    this._sampleSource = null;
    this._sampleLoaded = false;
    this._lairSource = null;
    this._lairLoaded = false;
    this._extSource = null;
    this._extLoaded = false;
    this._afterburnerBuffer = null;
    this._gearBuffer = null;
    this.jetLevel = 0;
    this.nextAmbientTimer = 3.5;
    this.initializedFlags = false;
    this.prevFlightMode = 'sas';
    this.invalidateCachedParams();
  }
}
