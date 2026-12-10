import { AudioEngine } from './audioEngine.js';
import { CombatSfx } from './combatSfx.js';
import { HeliSynth } from './heliSynth.js';

/**
 * Unified Airwolf audio facade combining a single Web AudioContext engine,
 * Bell 222A propulsion & cockpit synth, and combat SFX.
 */
export class AirwolfAudio {
  constructor() {
    this._engine = new AudioEngine();
    this._combat = new CombatSfx(this._engine);
    this._heli = new HeliSynth(this._engine, this._combat);
    this._prefetched = false;
  }

  get muted() {
    return this._engine.muted;
  }

  get ready() {
    return this._engine.ready;
  }

  /**
   * Starts lazy background fetching of FLAC/MP3 audio assets (call after auth).
   */
  prefetch() {
    if (this._prefetched) return;
    this._prefetched = true;
    this._heli.prefetch();
    this._combat.prefetch();
  }

  unlock() {
    this.prefetch();
    return this._engine.ensureContext();
  }

  setFlightActive(active) {
    this._engine.setFlightActive(active);
    if (!active) {
      this._combat.stopChaingunBurst(0.02);
      this._heli.stopAfterburnerEngage(0.05);
      this._heli.stopGearCycle(0.04);
    }
    this._heli.invalidateCachedParams();
  }

  setInteriorActive(active) {
    this._engine.setInteriorActive(active);
    this._heli.invalidateCachedParams();
  }

  setMuted(muted) {
    if (muted) {
      this._combat.stopChaingunBurst(0.02);
      this._heli.stopAfterburnerEngage(0.05);
      this._heli.stopGearCycle(0.04);
    } else {
      this.unlock();
    }
    this._engine.setMuted(muted);
    this._heli.invalidateCachedParams();
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  suspend() {
    this._combat.stopChaingunBurst(0.02);
    this._engine.suspend();
  }

  resume() {
    this._engine.resume();
  }

  setCannonFiring(firing, canStart = true) {
    this._combat.setCannonFiring(firing, canStart);
  }

  playCannonShot() {
    this._combat.playCannonShot();
  }

  playMissileLaunch() {
    this._combat.playMissileLaunch();
  }

  playRocketShot() {
    this._combat.playRocketShot();
  }

  playLockTone(locked = false) {
    this._combat.playLockTone(locked);
  }

  playExplosion(distance = 60) {
    this._combat.playExplosion(distance);
  }

  playImpactScrape(intensity = 0.6) {
    this._combat.playImpactScrape(intensity);
  }

  playMissionComplete() {
    this._combat.playMissionComplete();
  }

  playTypingChar(char = 'a', volume = 0.08) {
    this._engine.playTypingChar(char, volume);
  }

  update(dt, state, input) {
    this._heli.update(dt, state, input);
  }

  dispose() {
    this._combat.dispose();
    this._heli.dispose();
    this._engine.dispose();
  }
}
