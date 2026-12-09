/**
 * Streaming HTMLAudio player for the Airwolf opening menu theme.
 * Decoupled from the in-flight Web Audio graph so helicopter sound suspension
 * on the menu never interrupts menu music, while honoring shared mute state
 * and browser autoplay restrictions.
 */
export class MenuMusic {
  /**
   * @param {{ src?: string, volume?: number, onStateChange?: () => void }} [options]
   */
  constructor(options = {}) {
    this.src = options.src || './audio/airwolf_theme.m4a';
    this.baseVolume = typeof options.volume === 'number' ? options.volume : 0.52;
    this.onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;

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
    if (this.onStateChange) {
      this.onStateChange();
    }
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
    if (event && (event.type === 'pointerdown' || event.type === 'touchstart' || event.type === 'click')) {
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('#opt-audio-btn')) {
        return;
      }
    }
    if (event && event.type === 'keydown' && event.code === 'KeyM') {
      return;
    }
    this.start();
  }

  /**
   * Synchronously unlocks the HTMLAudio element inside a user gesture (e.g.
   * before an async password check) so subsequent start() isn't blocked by
   * browser autoplay policy.
   */
  prime() {
    if (this.muted || !this.audio || !this.audio.paused) return;
    this.audio.volume = 0;
    try {
      const p = this.audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Ignore if blocked
    }
  }

  /**
   * Starts or resumes looping playback while on the opening menu.
   * Handles browser autoplay blocks by waiting silently for the next user gesture.
   * @param {{ reset?: boolean }} [options]
   */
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

    if (!this.audio.paused) {
      this._playPending = false;
      this.awaitingGesture = false;
      this._detachGestureListeners();
      this.playing = true;
      this._fadeTo(this.baseVolume, 260);
      this._notify();
      return;
    }

    const token = ++this._playToken;
    this._playPending = true;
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
          if (token === this._playToken) {
            this._playPending = false;
          }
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

  /**
   * Fades out cleanly when leaving the opening menu and rewinds to start.
   * @param {number} [fadeOutMs]
   */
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

  /**
   * Synchronizes shared game mute state with the menu theme player.
   * @param {boolean} muted
   */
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
}
