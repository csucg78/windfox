/**
 * Explicit top-level screen / session state machine for Airwolf.
 * Replaces ad-hoc combinations of scattered booleans across main.js.
 */

export const ScreenState = Object.freeze({
  AUTH: 'auth',
  LOADING: 'loading',
  MENU: 'menu',
  SHOWCASE: 'showcase',
  MISSION_INTRO: 'mission_intro',
  PLAYING: 'playing',
  PAUSED: 'paused',
});

export class GameStateMachine {
  constructor(initialState = ScreenState.AUTH) {
    this._state = initialState;
    this._listeners = new Set();
  }

  get current() {
    return this._state;
  }

  transition(nextState) {
    if (nextState === this._state) return false;
    const prevState = this._state;
    this._state = nextState;
    for (const listener of this._listeners) {
      listener(nextState, prevState);
    }
    return true;
  }

  onChange(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  get isAuth() {
    return this._state === ScreenState.AUTH;
  }

  get isLoading() {
    return this._state === ScreenState.LOADING;
  }

  get isInMenu() {
    return this._state === ScreenState.MENU || this._state === ScreenState.SHOWCASE;
  }

  get isShowcase() {
    return this._state === ScreenState.SHOWCASE;
  }

  get isInSession() {
    return (
      this._state === ScreenState.MISSION_INTRO ||
      this._state === ScreenState.PLAYING ||
      this._state === ScreenState.PAUSED
    );
  }

  get isMissionIntro() {
    return this._state === ScreenState.MISSION_INTRO;
  }

  get isPlaying() {
    return this._state === ScreenState.PLAYING;
  }

  get isPaused() {
    return this._state === ScreenState.PAUSED;
  }

  get acceptsFlightInput() {
    return this._state === ScreenState.PLAYING;
  }
}
