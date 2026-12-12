import { ASSETS } from '../core/constants.js';

/**
 * Streaming HTMLAudio player for the Airwolf opening menu theme.
 * Decoupled from DOM IDs and keybindings via an optional `ignoreGesture` predicate.
 */
export class MenuMusic {
  constructor(options = {}) {
    this.src = options.src || ASSETS.AIRWOLF_THEME;
    this.baseVolume = typeof options.volume === 'number' ? options.volume : 0.52;
    this.onStateChange =
      typeof options.onStateChange === 'function' ? options.onStateChange : null;
    this.ignoreGesture =
      typeof options.ignoreGesture === 'function' ? options.ignoreGesture : null;

    this.active = false;
    this.muted = false;
    this.playing = false;
    this.awaitingGesture = false;

    this._fadeToken = 0;
    this._fadeRaf = null;
    this._playToken = 0;
    this._playPending = false;
    this._gestureAttached = false;
    this._onGesture = this._handleGesture.bind(this);

    if (typeof Audio !== 'undefined') {
      this.audio = new Audio(this.src);
      this.audio.loop = true;
      this.audio.preload = 'auto';
      this.audio.volume = 0;
    } else {
      this.audio = null;
    }
  }

  _notify() {
    if (this.onStateChange) this.onStateChange();
  }

  _cancelFade() {
    this._fadeToken++;
    if (this._fadeRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._fadeRaf);
      this._fadeRaf = null;
    }
  }

  _fadeTo(targetVol, durationMs, onDone = null) {
    if (!this.audio) {
      if (onDone) onDone();
      return;
    }
    this._cancelFade();
    const token = this._fadeToken;
    const startVol = this.audio.volume;
    const clampedTarget = Math.max(0, Math.min(1, targetVol));

    if (
      durationMs <= 0 ||
      typeof requestAnimationFrame !== 'function' ||
      typeof performance === 'undefined' ||
      Math.abs(clampedTarget - startVol) < 0.002
    ) {
      this.audio.volume = clampedTarget;
      if (onDone) onDone();
      return;
    }

    const startTime = performance.now();
    const step = (now) => {
      if (token !== this._fadeToken) return;
      const t = Math.min(1, Math.max(0, (now - startTime) / durationMs));
      this.audio.volume = startVol + (clampedTarget - startVol) * t;
      if (t < 1) {
        this._fadeRaf = requestAnimationFrame(step);
      } else {
        this._fadeRaf = null;
        this.audio.volume = clampedTarget;
        if (onDone) onDone();
      }
    };
    this._fadeRaf = requestAnimationFrame(step);
  }

  _attachGestureListeners() {
    if (this._gestureAttached || typeof window === 'undefined') return;
    this._gestureAttached = true;
    window.addEventListener('pointerdown', this._onGesture, true);
    window.addEventListener('touchstart', this._onGesture, true);
    window.addEventListener('click', this._onGesture, true);
    window.addEventListener('keydown', this._onGesture, true);
  }

  _detachGestureListeners() {
    if (!this._gestureAttached || typeof window === 'undefined') return;
    this._gestureAttached = false;
    window.removeEventListener('pointerdown', this._onGesture, true);
    window.removeEventListener('touchstart', this._onGesture, true);
    window.removeEventListener('click', this._onGesture, true);
    window.removeEventListener('keydown', this._onGesture, true);
  }

  _handleGesture(event) {
    if (!this.active || this.muted || !this.awaitingGesture) {
      this._detachGestureListeners();
      return;
    }
    if (this._playPending) return;
    if (this.ignoreGesture && this.ignoreGesture(event)) {
      return;
    }
    this.start();
  }

  prime() {
    if (this.muted || !this.audio || !this.audio.paused || this._playPending) return;
    const token = ++this._playToken;
    this._playPending = true;
    this.awaitingGesture = false;
    this._cancelFade();
    this.audio.preload = 'auto';
    this.audio.volume = 0;

    let playResult;
    try {
      playResult = this.audio.play();
    } catch {
      playResult = Promise.reject();
    }

    if (playResult && typeof playResult.then === 'function') {
      playResult
        .then(() => {
          if (token === this._playToken) this._playPending = false;
          if (this.muted) {
            this.audio.pause();
            this.audio.volume = 0;
            this.playing = false;
            return;
          }
          if (token !== this._playToken) return;
          if (this.active) {
            this.awaitingGesture = false;
            this._detachGestureListeners();
            this.playing = true;
            this._fadeTo(this.baseVolume, 220);
            this._notify();
          }
        })
        .catch(() => {
          if (token !== this._playToken) return;
          this._playPending = false;
          if (this.active && !this.muted) {
            this.playing = false;
            this.awaitingGesture = true;
            this._attachGestureListeners();
            this._notify();
          }
        });
    } else {
      this._playPending = false;
      if (this.active && !this.muted) {
        this.awaitingGesture = false;
        this._detachGestureListeners();
        this.playing = true;
        this._fadeTo(this.baseVolume, 220);
        this._notify();
      }
    }
  }

  start({ reset = false } = {}) {
    this.active = true;
    if (!this.audio) return;

    if (reset) {
      try {
        this.audio.currentTime = 0;
      } catch {
        // Ignore if metadata is not yet loaded
      }
    }

    if (this.muted) {
      this._cancelFade();
      this._playPending = false;
      this.audio.volume = 0;
      this.audio.pause();
      this.playing = false;
      this.awaitingGesture = false;
      this._detachGestureListeners();
      this._notify();
      return;
    }

    if (this._playPending) {
      this._notify();
      return;
    }

    if (!this.audio.paused) {
      this._playPending = false;
      this.awaitingGesture = false;
      this._detachGestureListeners();
      this.playing = true;
      this._fadeTo(this.baseVolume, 220);
      this._notify();
      return;
    }

    const token = ++this._playToken;
    this._playPending = true;
    this.awaitingGesture = false;
    this._cancelFade();
    this.audio.preload = 'auto';
    this.audio.volume = 0;

    let playResult;
    try {
      playResult = this.audio.play();
    } catch {
      playResult = Promise.reject();
    }

    if (playResult && typeof playResult.then === 'function') {
      playResult
        .then(() => {
          if (token === this._playToken) this._playPending = false;
          if (!this.active || this.muted) {
            this.audio.pause();
            this.audio.volume = 0;
            this.playing = false;
            return;
          }
          if (token !== this._playToken) return;
          this.awaitingGesture = false;
          this._detachGestureListeners();
          this.playing = true;
          this._fadeTo(this.baseVolume, 300);
          this._notify();
        })
        .catch(() => {
          if (token !== this._playToken) return;
          this._playPending = false;
          if (!this.active || this.muted) return;
          this.playing = false;
          this.awaitingGesture = true;
          this._attachGestureListeners();
          this._notify();
        });
    } else {
      this._playPending = false;
      this.awaitingGesture = false;
      this._detachGestureListeners();
      this.playing = true;
      this._fadeTo(this.baseVolume, 300);
      this._notify();
    }
  }

  stop(fadeOutMs = 320) {
    this.active = false;
    this.awaitingGesture = false;
    this._playPending = false;
    this._playToken++;
    this._detachGestureListeners();

    if (!this.audio) {
      this.playing = false;
      this._notify();
      return;
    }

    if (this.audio.paused) {
      this._cancelFade();
      this.audio.volume = 0;
      try {
        this.audio.currentTime = 0;
      } catch {
        // Ignore if unloaded
      }
      this.playing = false;
      this._notify();
      return;
    }

    const stopToken = this._playToken;
    this._fadeTo(0, fadeOutMs, () => {
      if (stopToken !== this._playToken) return;
      this.audio.pause();
      this.audio.volume = 0;
      try {
        this.audio.currentTime = 0;
      } catch {
        // Ignore if unloaded
      }
      this.playing = false;
      this._notify();
    });
  }

  pauseForVisibility() {
    if (this.audio && !this.audio.paused) {
      this._cancelFade();
      this.audio.pause();
    }
  }

  resumeFromVisibility() {
    if (this.active && !this.muted) {
      this.start();
    }
  }

  setMuted(muted) {
    const nextMuted = Boolean(muted);
    this.muted = nextMuted;

    if (nextMuted) {
      this._cancelFade();
      this._playPending = false;
      this._playToken++;
      this.playing = false;
      this.awaitingGesture = false;
      this._detachGestureListeners();
      if (this.audio) {
        this.audio.volume = 0;
        this.audio.pause();
      }
      this._notify();
      return;
    }

    if (this.active) {
      this.start();
    } else {
      this._notify();
    }
  }

  dispose() {
    this.stop(0);
    if (this.audio) {
      this.audio.src = '';
      this.audio = null;
    }
  }
}
