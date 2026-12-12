import * as THREE from 'three';
import { GamepadInput } from './gamepadInput.js';

const PREVENTED_KEYS = new Set([
  'Space',
  'Tab',
  'KeyH',
  'ControlLeft',
  'ControlRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export const IDLE_FLIGHT_INPUT = Object.freeze({
  thrust: 0,
  yaw: 0,
  strafe: 0,
  vertical: 0,
  turboHeld: false,
  acroHold: false,
  analogCyclic: false,
  fireCannon: false,
  fireMissile: false,
  toggleGear: false,
  toggleWeapons: false,
  toggleFlightMode: false,
  toggleRotorSpool: false,
  toggleFilmCadence: false,
});

function applyDeadzone(value, deadzone = 0.04) {
  if (!Number.isFinite(value)) return 0;
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  return value < 0 ? -scaled : scaled;
}

/**
 * Centralized keyboard, mouse-cyclic (pointer lock), orbit/wheel, and PS5 DualSense
 * gamepad input manager gated by the top-level GameStateMachine.
 */
export class InputManager {
  constructor({ canvas, stateMachine, uiIgnoreElements = [], callbacks = {} }) {
    this._canvas = canvas;
    this._sm = stateMachine;
    this._uiIgnoreElements = uiIgnoreElements.filter(Boolean);
    this._cb = callbacks;

    this._keys = new Set();
    this._mouseFireCannon = false;
    this._mouseCyclicEnabled = false;
    this._mouseStickX = 0;
    this._mouseStickY = 0;
    this._isOrbitDragging = false;
    this._lastPointerX = 0;
    this._lastPointerY = 0;

    // One-shot keyboard edge queues
    this._gearToggleQueued = false;
    this._weaponsToggleQueued = false;
    this._flightModeToggleQueued = false;
    this._rotorSpoolToggleQueued = false;
    this._filmCadenceToggleQueued = false;
    this._missileFireQueued = false;

    // Reusable per-frame flight input snapshot
    this.flightInput = {
      thrust: 0,
      yaw: 0,
      strafe: 0,
      vertical: 0,
      turboHeld: false,
      acroHold: false,
      analogCyclic: false,
      fireCannon: false,
      fireMissile: false,
      toggleGear: false,
      toggleWeapons: false,
      toggleFlightMode: false,
      toggleRotorSpool: false,
      toggleFilmCadence: false,
    };

    this.gamepad = new GamepadInput({
      onConnectionChange: (info) => {
        if (this._cb.onGamepadConnectionChange) {
          this._cb.onGamepadConnectionChange(info);
        }
      },
      onLayoutChange: (layout) => {
        if (this._cb.onGamepadLayoutChange) {
          this._cb.onGamepadLayoutChange(layout);
        }
      },
    });

    this._bindEvents();
  }

  get mouseCyclicEnabled() {
    return this._mouseCyclicEnabled;
  }

  get mouseStickX() {
    return this._mouseStickX;
  }

  get mouseStickY() {
    return this._mouseStickY;
  }

  setMouseCyclic(enabled) {
    const next = Boolean(enabled) && this._sm.acceptsFlightInput;
    if (this._mouseCyclicEnabled === next && (!next || document.pointerLockElement === this._canvas)) {
      if (!next) {
        this._mouseStickX = 0;
        this._mouseStickY = 0;
      }
      return;
    }
    this._mouseCyclicEnabled = next;
    this._mouseStickX = 0;
    this._mouseStickY = 0;

    if (next) {
      try {
        if (this._canvas.requestPointerLock && document.pointerLockElement !== this._canvas) {
          const p = this._canvas.requestPointerLock();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {
        // Relative pointer fallback still works when pointer lock is unavailable
      }
    } else if (typeof document !== 'undefined' && document.pointerLockElement === this._canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore pointer lock exit errors
      }
    }

    if (this._cb.onMouseCyclicChange) {
      this._cb.onMouseCyclicChange(this._mouseCyclicEnabled);
    }
  }

  resetStick() {
    this._mouseStickX = 0;
    this._mouseStickY = 0;
  }

  clear() {
    this._keys.clear();
    this._mouseFireCannon = false;
    this._isOrbitDragging = false;
    this.setMouseCyclic(false);
    this._gearToggleQueued = false;
    this._weaponsToggleQueued = false;
    this._flightModeToggleQueued = false;
    this._rotorSpoolToggleQueued = false;
    this._filmCadenceToggleQueued = false;
    this._missileFireQueued = false;
    this.gamepad.clear();
  }

  pollGamepad() {
    return this.gamepad.poll();
  }

  readFlightInput(dt = 0.016, flightMode = 'sas', gp = this.gamepad.state) {
    const kbThrust =
      (this._keys.has('KeyW') || this._keys.has('ArrowUp') ? 1 : 0) -
      (this._keys.has('KeyS') || this._keys.has('ArrowDown') ? 1 : 0);
    const kbYaw =
      (this._keys.has('KeyA') || this._keys.has('ArrowLeft') ? 1 : 0) -
      (this._keys.has('KeyD') || this._keys.has('ArrowRight') ? 1 : 0);
    const kbStrafe = (this._keys.has('KeyE') ? 1 : 0) - (this._keys.has('KeyQ') ? 1 : 0);
    const kbVertical =
      (this._keys.has('Space') ? 1 : 0) -
      (this._keys.has('ShiftLeft') || this._keys.has('ShiftRight') ? 1 : 0);

    if (this._mouseCyclicEnabled) {
      const stickDecay = Math.exp(-(flightMode === 'acro' ? 0.85 : 2.2) * dt);
      this._mouseStickX *= stickDecay;
      this._mouseStickY *= stickDecay;
      if (Math.abs(this._mouseStickX) < 0.005) this._mouseStickX = 0;
      if (Math.abs(this._mouseStickY) < 0.005) this._mouseStickY = 0;
    } else {
      this._mouseStickX = 0;
      this._mouseStickY = 0;
    }

    const msThrust = this._mouseCyclicEnabled ? applyDeadzone(this._mouseStickY, 0.04) : 0;
    const msStrafe = this._mouseCyclicEnabled ? applyDeadzone(this._mouseStickX, 0.04) : 0;

    const gpThrust = gp.connected ? gp.thrust : 0;
    const gpYaw = gp.connected ? gp.yaw : 0;
    const gpStrafe = gp.connected ? gp.strafe : 0;
    const gpVertical = gp.connected ? gp.vertical : 0;

    const out = this.flightInput;
    out.thrust = THREE.MathUtils.clamp(kbThrust + gpThrust + msThrust, -1, 1);
    out.yaw = THREE.MathUtils.clamp(kbYaw + gpYaw, -1, 1);
    out.strafe = THREE.MathUtils.clamp(kbStrafe + gpStrafe + msStrafe, -1, 1);
    out.vertical = THREE.MathUtils.clamp(kbVertical + gpVertical, -1, 1);
    out.analogCyclic = Boolean(
      (this._mouseCyclicEnabled && (Math.abs(msThrust) > 0 || Math.abs(msStrafe) > 0)) ||
        (gp.connected && gp.analogCyclic)
    );

    out.turboHeld = this._keys.has('KeyF') || (gp.connected && gp.turboHeld);
    out.acroHold =
      this._keys.has('ControlLeft') ||
      this._keys.has('ControlRight') ||
      (gp.connected && gp.acroHold);
    out.fireCannon =
      this._mouseFireCannon || this._keys.has('KeyJ') || (gp.connected && gp.fireCannon);
    out.fireMissile = this._missileFireQueued || (gp.connected && gp.fireMissile);
    this._missileFireQueued = false;

    out.toggleGear = this._gearToggleQueued || (gp.connected && gp.toggleGear);
    out.toggleWeapons = this._weaponsToggleQueued || (gp.connected && gp.toggleWeapons);
    out.toggleFlightMode = this._flightModeToggleQueued || (gp.connected && gp.toggleFlightMode);
    out.toggleRotorSpool = this._rotorSpoolToggleQueued || (gp.connected && gp.toggleRotorSpool);
    out.toggleFilmCadence = this._filmCadenceToggleQueued;

    this._gearToggleQueued = false;
    this._weaponsToggleQueued = false;
    this._flightModeToggleQueued = false;
    this._rotorSpoolToggleQueued = false;
    this._filmCadenceToggleQueued = false;

    if (gp.connected) {
      if (gp.hasActiveFlightInput || gp.fireMissile || gp.toggleGear || gp.toggleViewMode) {
        this._cb.onAudioUnlock?.();
      }
      if (gp.toggleViewMode) {
        this._cb.onToggleViewMode?.();
      }
      if (gp.toggleMute) {
        this._cb.onToggleMute?.();
      }
      if (gp.toggleControls) {
        this._cb.onToggleControls?.();
      }
      if (gp.toggleLayout) {
        this.gamepad.toggleLayout();
      }
      if (gp.resetCamera) {
        this.resetStick();
        this._cb.onResetCamera?.();
      }
      if (gp.cameraPitch !== 0) {
        this._cb.onGamepadCameraPitch?.(gp.cameraPitch, dt);
      }
    }

    return out;
  }

  _isIgnoredUiTarget(target) {
    for (let i = 0; i < this._uiIgnoreElements.length; i++) {
      if (this._uiIgnoreElements[i].contains(target)) {
        return true;
      }
    }
    return false;
  }

  _bindEvents() {
    this._onKeyDown = (event) => {
      if (!this._sm.isInSession) {
        this._cb.onMenuKeyDown?.(event);
        return;
      }

      if (event.code === 'Escape') {
        event.preventDefault();
        if (!event.repeat) {
          this._cb.onTogglePause?.();
        }
        return;
      }

      if (this._sm.isPaused) {
        if (!event.repeat && event.code === 'Enter') {
          event.preventDefault();
          this._cb.onOpenMenu?.();
        }
        return;
      }

      if (this._sm.isMissionIntro) {
        return;
      }

      if (PREVENTED_KEYS.has(event.code) || (event.ctrlKey && !event.metaKey)) {
        event.preventDefault();
      }

      this._cb.onAudioUnlock?.();

      if (!event.repeat) {
        if (event.code === 'KeyG') this._gearToggleQueued = true;
        if (event.code === 'KeyX') this._weaponsToggleQueued = true;
        if (event.code === 'KeyH') this._flightModeToggleQueued = true;
        if (event.code === 'KeyB') this.setMouseCyclic(!this._mouseCyclicEnabled);
        if (event.code === 'KeyK') this._missileFireQueued = true;
        if (event.code === 'KeyP') this._cb.onEndScreenAction?.();
        if (event.code === 'KeyN') this._cb.onNextMissionShortcut?.();
        if (event.code === 'KeyR') this._rotorSpoolToggleQueued = true;
        if (event.code === 'KeyC') this._filmCadenceToggleQueued = true;
        if (event.code === 'KeyV') {
          this.resetStick();
          this._cb.onResetCamera?.();
        }
        if (event.code === 'KeyM') this._cb.onToggleMute?.();
        if (event.code === 'Tab') this._cb.onToggleViewMode?.();
        if (event.code === 'Digit1') this._cb.onSetViewMode?.('external');
        if (event.code === 'Digit2') this._cb.onSetViewMode?.('cockpit');
        if (event.code === 'Backquote' || event.key === '~' || event.key === '`') {
          event.preventDefault();
          this._cb.onToggleControls?.();
        }
      }
      this._keys.add(event.code);
    };

    this._onKeyUp = (event) => {
      this._keys.delete(event.code);
    };

    this._onWindowPointerDown = (event) => {
      if (!this._sm.acceptsFlightInput) return;
      if (this._isIgnoredUiTarget(event.target)) return;
      this._cb.onAudioUnlock?.();
    };

    this._onWindowPointerUp = (event) => {
      if (event.button === 0) {
        this._mouseFireCannon = false;
      }
    };

    this._onWindowBlur = () => {
      this.clear();
    };

    this._onPointerLockChange = () => {
      if (this._mouseCyclicEnabled && document.pointerLockElement !== this._canvas) {
        this.setMouseCyclic(false);
      }
    };

    // Guard wheel against non-gameplay states so menu scrolling & overlays stay unaffected
    this._onWheel = (event) => {
      if (!this._sm.acceptsFlightInput) return;
      event.preventDefault();
      this._cb.onWheelOrbit?.(event.deltaX, event.deltaY, event.altKey);
    };

    this._onCanvasContextMenu = (event) => {
      event.preventDefault();
    };

    this._onCanvasPointerDown = (event) => {
      if (!this._sm.acceptsFlightInput) return;
      if (event.altKey) {
        this._isOrbitDragging = true;
        this._lastPointerX = event.clientX;
        this._lastPointerY = event.clientY;
        this._canvas.setPointerCapture(event.pointerId);
        return;
      }
      if (event.button === 0) {
        this._mouseFireCannon = true;
      } else if (event.button === 2) {
        this._missileFireQueued = true;
      }
    };

    this._onCanvasPointerMove = (event) => {
      if (!this._sm.acceptsFlightInput) return;
      if (this._isOrbitDragging) {
        const dx = event.clientX - this._lastPointerX;
        const dy = event.clientY - this._lastPointerY;
        this._lastPointerX = event.clientX;
        this._lastPointerY = event.clientY;
        this._cb.onPointerDragOrbit?.(dx, dy);
        return;
      }
      if (this._mouseCyclicEnabled && !this._cb.isCrashed?.()) {
        const dx = event.movementX || 0;
        const dy = event.movementY || 0;
        if (dx !== 0 || dy !== 0) {
          this._mouseStickX += dx * 0.0038;
          this._mouseStickY -= dy * 0.0038;
          const len = Math.hypot(this._mouseStickX, this._mouseStickY);
          if (len > 1) {
            this._mouseStickX /= len;
            this._mouseStickY /= len;
          }
        }
      }
    };

    this._onCanvasPointerUp = (event) => {
      if (this._isOrbitDragging) {
        this._isOrbitDragging = false;
        if (this._canvas.hasPointerCapture(event.pointerId)) {
          this._canvas.releasePointerCapture(event.pointerId);
        }
      }
    };

    this._onCanvasPointerCancel = () => {
      this._isOrbitDragging = false;
    };

    this._onCanvasDblClick = () => {
      if (!this._sm.acceptsFlightInput) return;
      this.resetStick();
      this._cb.onResetCamera?.();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('pointerdown', this._onWindowPointerDown);
    window.addEventListener('pointerup', this._onWindowPointerUp);
    window.addEventListener('blur', this._onWindowBlur);
    window.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this._onPointerLockChange);

    this._canvas.addEventListener('contextmenu', this._onCanvasContextMenu);
    this._canvas.addEventListener('pointerdown', this._onCanvasPointerDown);
    this._canvas.addEventListener('pointermove', this._onCanvasPointerMove);
    this._canvas.addEventListener('pointerup', this._onCanvasPointerUp);
    this._canvas.addEventListener('pointercancel', this._onCanvasPointerCancel);
    this._canvas.addEventListener('dblclick', this._onCanvasDblClick);
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('pointerdown', this._onWindowPointerDown);
    window.removeEventListener('pointerup', this._onWindowPointerUp);
    window.removeEventListener('blur', this._onWindowBlur);
    window.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);

    this._canvas.removeEventListener('contextmenu', this._onCanvasContextMenu);
    this._canvas.removeEventListener('pointerdown', this._onCanvasPointerDown);
    this._canvas.removeEventListener('pointermove', this._onCanvasPointerMove);
    this._canvas.removeEventListener('pointerup', this._onCanvasPointerUp);
    this._canvas.removeEventListener('pointercancel', this._onCanvasPointerCancel);
    this._canvas.removeEventListener('dblclick', this._onCanvasDblClick);

    this.gamepad.dispose();
  }
}
