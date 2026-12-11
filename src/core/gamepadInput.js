/**
 * Modular HTML5 Gamepad API manager tuned for PS5 DualSense controllers
 * on macOS (Bluetooth & USB-C) across Chrome and Safari.
 *
 * Uses W3C "standard" mapping by default with a safe fallback for non-standard
 * mappings, radial stick deadzones with exponential response curves, analog
 * L2/R2 triggers, clean edge-triggered button events, and feature-detected
 * dual-rumble haptics.
 */

const STICK_DEADZONE = 0.13;
const STICK_CURVE_EXP = 1.45;
const AXIAL_SNAP = 0.06; // Light axial deadband so straight climbs don't accidentally yaw
const TRIGGER_DEADZONE = 0.04;
const TRIGGER_CURVE_EXP = 1.15;
const FIRE_TRIGGER_THRESHOLD = 0.12;
const TURBO_TRIGGER_THRESHOLD = 0.15;
const BUTTON_PRESS_THRESHOLD = 0.35;
const MAX_TRACKED_BUTTONS = 20;
const GAMEPAD_LAYOUT_STORAGE_KEY = 'airwolf_gamepad_layout';

export const GAMEPAD_LAYOUT = Object.freeze({
  PILOT: 'pilot',   // Mode 2 heli/drone: L-Stick = Climb/Yaw, R-Stick = Pitch/Roll
  ARCADE: 'arcade', // Easy vehicle: L-Stick = Fly Fwd-Back/Turn, R-Stick = Climb/Strafe
});

function loadSavedLayout() {
  if (typeof window === 'undefined' || !window.localStorage) return GAMEPAD_LAYOUT.PILOT;
  try {
    const saved = window.localStorage.getItem(GAMEPAD_LAYOUT_STORAGE_KEY);
    return saved === GAMEPAD_LAYOUT.ARCADE ? GAMEPAD_LAYOUT.ARCADE : GAMEPAD_LAYOUT.PILOT;
  } catch {
    return GAMEPAD_LAYOUT.PILOT;
  }
}

function saveLayout(layout) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(GAMEPAD_LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Ignore storage failures
  }
}

function applyAxialSnap(value, threshold = AXIAL_SNAP) {
  const abs = Math.abs(value);
  if (abs <= threshold) return 0;
  return Math.sign(value) * ((abs - threshold) / (1 - threshold));
}

// W3C "standard" Gamepad button indices (PlayStation DualSense layout)
export const PS_BUTTON = Object.freeze({
  CROSS: 0,      // ✕
  CIRCLE: 1,     // ○
  SQUARE: 2,     // □
  TRIANGLE: 3,   // △
  L1: 4,
  R1: 5,
  L2: 6,
  R2: 7,
  CREATE: 8,     // Create / Share
  OPTIONS: 9,    // Options
  L3: 10,        // Left Stick Click
  R3: 11,        // Right Stick Click
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
  PS: 16,
  TOUCHPAD: 17,
});

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Applies a circular (radial) deadzone with smooth rescaling and a slight
 * exponential curve for drift-free precision around stick center.
 */
function shapeRadialStick(rawX, rawY, deadzone = STICK_DEADZONE, exponent = STICK_CURVE_EXP) {
  const x = Number.isFinite(rawX) ? clamp(rawX, -1, 1) : 0;
  const y = Number.isFinite(rawY) ? clamp(rawY, -1, 1) : 0;
  const mag = Math.hypot(x, y);
  if (mag <= deadzone || mag < 1e-6) {
    return { x: 0, y: 0 };
  }
  const rescaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const curved = Math.pow(rescaled, exponent);
  const scale = curved / mag;
  return {
    x: clamp(x * scale, -1, 1),
    y: clamp(y * scale, -1, 1),
  };
}

/**
 * Shapes an analog trigger value in [0, 1] with a light deadzone and curve.
 */
function shapeTrigger(rawVal) {
  if (!Number.isFinite(rawVal) || rawVal <= TRIGGER_DEADZONE) return 0;
  const rescaled = Math.min(1, (rawVal - TRIGGER_DEADZONE) / (1 - TRIGGER_DEADZONE));
  return Math.pow(rescaled, TRIGGER_CURVE_EXP);
}

function isDualSenseId(id = '') {
  const lower = String(id).toLowerCase();
  return (
    lower.includes('dualsense') ||
    lower.includes('054c') ||
    lower.includes('0ce6') ||
    lower.includes('0df2') ||
    lower.includes('playstation') ||
    lower.includes('wireless controller')
  );
}

function formatControllerLabel(id = '') {
  const lower = String(id).toLowerCase();
  if (lower.includes('0df2') || lower.includes('dualsense edge')) {
    return 'DUALSENSE EDGE';
  }
  if (isDualSenseId(lower)) {
    return 'DUALSENSE';
  }
  return 'GAMEPAD';
}

function readButtonValue(gp, index) {
  const btn = gp.buttons && gp.buttons[index];
  if (!btn) return 0;
  if (typeof btn.value === 'number' && Number.isFinite(btn.value)) {
    return clamp(btn.value, 0, 1);
  }
  return btn.pressed ? 1 : 0;
}

function readButtonPressed(gp, index) {
  const btn = gp.buttons && gp.buttons[index];
  if (!btn) return false;
  return Boolean(btn.pressed || (typeof btn.value === 'number' && btn.value > BUTTON_PRESS_THRESHOLD));
}

/**
 * Reads stick axes and analog triggers for both W3C "standard" mapping and
 * non-standard raw HID fallbacks without throwing on missing indices.
 */
function readAxesAndTriggers(gp) {
  const axes = gp.axes || [];
  const isStandard = gp.mapping === 'standard';

  let rawLX = axes[0] ?? 0;
  let rawLY = axes[1] ?? 0;
  let rawRX = axes[2] ?? 0;
  let rawRY = axes[3] ?? 0;
  let rawL2 = readButtonValue(gp, PS_BUTTON.L2);
  let rawR2 = readButtonValue(gp, PS_BUTTON.R2);

  if (!isStandard) {
    // Non-standard raw HID fallback (common on some non-standard DualSense profiles:
    // axes[0]=LX, axes[1]=LY, axes[2]=RX, axes[5]=RY, axes[3]=L2(-1..1), axes[4]=R2(-1..1))
    if (axes.length >= 6) {
      rawRY = axes[5] ?? 0;
      if (rawL2 === 0 && Number.isFinite(axes[3])) {
        rawL2 = clamp((axes[3] + 1) * 0.5, 0, 1);
      }
      if (rawR2 === 0 && Number.isFinite(axes[4])) {
        rawR2 = clamp((axes[4] + 1) * 0.5, 0, 1);
      }
    }
  }

  return { rawLX, rawLY, rawRX, rawRY, rawL2, rawR2 };
}

export class GamepadInput {
  constructor({ onConnectionChange = null, onLayoutChange = null } = {}) {
    this._onConnectionChange = typeof onConnectionChange === 'function' ? onConnectionChange : null;
    this._onLayoutChange = typeof onLayoutChange === 'function' ? onLayoutChange : null;
    this._layout = loadSavedLayout();
    this._activeIndex = -1;
    this._connected = false;
    this._controllerName = '';
    this._isDualSense = false;
    this._mapping = '';

    this._prevButtons = new Uint8Array(MAX_TRACKED_BUTTONS);
    this._currButtons = new Uint8Array(MAX_TRACKED_BUTTONS);
    this._justPressed = new Uint8Array(MAX_TRACKED_BUTTONS);

    // Stick menu navigation repeat state
    this._prevStickMenuDir = 0;

    // Haptics throttling & priority state
    this._hapticsLockUntil = 0;
    this._lastContinuousRumbleAt = 0;

    // Public snapshot updated every frame by poll()
    this.state = {
      connected: false,
      isDualSense: false,
      controllerName: '',
      mapping: '',
      // Flight axes (-1..1)
      layout: this._layout,
      thrust: 0,       // Pitch forward/back (+1 forward/nose-down, -1 back/nose-up)
      strafe: 0,       // Roll/bank/strafe (+1 right, -1 left)
      yaw: 0,          // Yaw left/right (+1 yaw left, -1 yaw right; matches kbYaw)
      vertical: 0,     // Collective climb/descend (+1 climb, -1 descend)
      cameraPitch: 0,  // Reserved for optional manual camera tilt (0 in normal flight)
      l2: 0,
      r2: 0,
      analogCyclic: false,
      hasActiveFlightInput: false,
      // Held flight/combat actions
      turboHeld: false,
      acroHold: false,
      fireCannon: false,
      // One-shot flight/combat actions (edge-triggered)
      fireMissile: false,
      toggleGear: false,
      toggleFlightMode: false,
      toggleViewMode: false,
      toggleWeapons: false,
      toggleRotorSpool: false,
      toggleMute: false,
      toggleControls: false,
      toggleLayout: false,
      resetCamera: false,
      pausePressed: false,
      // Menu / UI navigation (edge-triggered)
      menuUp: false,
      menuDown: false,
      menuConfirm: false,
      menuBack: false,
      menuSecondary: false,
      menuTertiary: false,
      anyFaceOrStartPressed: false,
    };

    this._onGamepadConnected = (event) => {
      const gp = event && event.gamepad;
      if (!gp) return;
      // Prefer DualSense if switching or if none is active
      if (this._activeIndex === -1 || isDualSenseId(gp.id)) {
        this._activeIndex = gp.index;
      }
      this._syncConnectionState(gp);
    };

    this._onGamepadDisconnected = (event) => {
      const gp = event && event.gamepad;
      if (!gp || gp.index === this._activeIndex) {
        const replacement = this._findBestGamepad(gp ? gp.index : -1);
        if (replacement) {
          this._activeIndex = replacement.index;
          this._syncConnectionState(replacement);
        } else {
          this._activeIndex = -1;
          this._resetInputs();
          this._syncConnectionState(null);
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this._onGamepadConnected);
      window.addEventListener('gamepaddisconnected', this._onGamepadDisconnected);
    }
  }

  get connected() {
    return this._connected;
  }

  get isDualSense() {
    return this._isDualSense;
  }

  get controllerName() {
    return this._controllerName;
  }

  get layout() {
    return this._layout;
  }

  setLayout(nextLayout) {
    const normalized =
      nextLayout === GAMEPAD_LAYOUT.ARCADE ? GAMEPAD_LAYOUT.ARCADE : GAMEPAD_LAYOUT.PILOT;
    if (this._layout === normalized) return this._layout;
    this._layout = normalized;
    this.state.layout = normalized;
    saveLayout(normalized);
    if (this._onLayoutChange) {
      this._onLayoutChange(normalized);
    }
    return this._layout;
  }

  toggleLayout() {
    return this.setLayout(
      this._layout === GAMEPAD_LAYOUT.PILOT ? GAMEPAD_LAYOUT.ARCADE : GAMEPAD_LAYOUT.PILOT
    );
  }

  _getGamepadsSafe() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    try {
      return navigator.getGamepads();
    } catch {
      return null;
    }
  }

  _findBestGamepad(excludeIndex = -1) {
    const pads = this._getGamepadsSafe();
    if (!pads) return null;
    let fallback = null;
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (!gp || !gp.connected || gp.index === excludeIndex) continue;
      if (isDualSenseId(gp.id)) return gp;
      if (!fallback) fallback = gp;
    }
    return fallback;
  }

  /**
   * Freshly queries navigator.getGamepads() on every call (required by Chromium).
   */
  _getFreshActiveGamepad() {
    const pads = this._getGamepadsSafe();
    if (!pads) return null;
    if (this._activeIndex >= 0) {
      const current = pads[this._activeIndex];
      if (current && current.connected) {
        return current;
      }
    }
    const found = this._findBestGamepad();
    if (found) {
      this._activeIndex = found.index;
      return found;
    }
    this._activeIndex = -1;
    return null;
  }

  _syncConnectionState(gp) {
    const nextConnected = Boolean(gp && gp.connected);
    const nextName = nextConnected ? formatControllerLabel(gp.id) : this._controllerName;
    const nextIsDualSense = nextConnected ? isDualSenseId(gp.id) : false;
    const nextMapping = nextConnected ? gp.mapping || 'non-standard' : '';

    const changed =
      nextConnected !== this._connected ||
      (nextConnected && nextName !== this._controllerName);

    this._connected = nextConnected;
    this._isDualSense = nextIsDualSense;
    this._mapping = nextMapping;
    if (nextConnected) {
      this._controllerName = nextName;
    }

    this.state.connected = this._connected;
    this.state.isDualSense = this._isDualSense;
    this.state.controllerName = this._controllerName;
    this.state.mapping = this._mapping;

    if (changed && this._onConnectionChange) {
      this._onConnectionChange({
        connected: this._connected,
        name: this._controllerName || 'GAMEPAD',
        isDualSense: this._isDualSense,
        mapping: this._mapping,
        id: gp ? gp.id : '',
      });
    }
  }

  _resetInputs() {
    this._prevButtons.fill(0);
    this._currButtons.fill(0);
    this._justPressed.fill(0);
    this._prevStickMenuDir = 0;

    const s = this.state;
    s.thrust = 0;
    s.strafe = 0;
    s.yaw = 0;
    s.vertical = 0;
    s.cameraPitch = 0;
    s.l2 = 0;
    s.r2 = 0;
    s.analogCyclic = false;
    s.hasActiveFlightInput = false;
    s.turboHeld = false;
    s.acroHold = false;
    s.fireCannon = false;
    s.fireMissile = false;
    s.toggleGear = false;
    s.toggleFlightMode = false;
    s.toggleViewMode = false;
    s.toggleWeapons = false;
    s.toggleRotorSpool = false;
    s.toggleMute = false;
    s.toggleControls = false;
    s.toggleLayout = false;
    s.resetCamera = false;
    s.pausePressed = false;
    s.menuUp = false;
    s.menuDown = false;
    s.menuConfirm = false;
    s.menuBack = false;
    s.menuSecondary = false;
    s.menuTertiary = false;
    s.anyFaceOrStartPressed = false;
  }

  /**
   * Call once per requestAnimationFrame tick to poll the active DualSense/gamepad.
   */
  poll() {
    const gp = this._getFreshActiveGamepad();
    if (!gp) {
      if (this._connected) {
        this._resetInputs();
        this._syncConnectionState(null);
      } else {
        this._resetInputs();
      }
      return this.state;
    }

    if (!this._connected) {
      this._syncConnectionState(gp);
    }

    const { rawLX, rawLY, rawRX, rawRY, rawL2, rawR2 } = readAxesAndTriggers(gp);

    const leftStick = shapeRadialStick(rawLX, rawLY);
    const rightStick = shapeRadialStick(rawRX, rawRY);
    const l2 = shapeTrigger(rawL2);
    const r2 = shapeTrigger(rawR2);

    // Update digital button states and edge-triggered presses
    const btnCount = Math.min(MAX_TRACKED_BUTTONS, gp.buttons ? gp.buttons.length : 0);
    for (let i = 0; i < MAX_TRACKED_BUTTONS; i++) {
      const pressed = i < btnCount && readButtonPressed(gp, i) ? 1 : 0;
      this._currButtons[i] = pressed;
      this._justPressed[i] = pressed && !this._prevButtons[i] ? 1 : 0;
      this._prevButtons[i] = pressed;
    }

    const isDown = (idx) => this._currButtons[idx] === 1;
    const wasPressed = (idx) => this._justPressed[idx] === 1;

    // Dual-stick flight mapping (both presets keep triggers for Guns & Turbo so thumbs never leave sticks):
    // - PILOT (Mode 2 heli/drone default): L-Stick = Climb/Descend + Yaw, R-Stick = Pitch + Roll/Strafe
    // - ARCADE (Easy vehicle):             L-Stick = Pitch + Yaw,         R-Stick = Climb/Descend + Roll/Strafe
    const leftUp = leftStick.y === 0 ? 0 : -leftStick.y;
    const rightUp = rightStick.y === 0 ? 0 : -rightStick.y;
    const isArcade = this._layout === GAMEPAD_LAYOUT.ARCADE;

    const vertical = isArcade ? applyAxialSnap(rightUp) : applyAxialSnap(leftUp);
    const yaw = applyAxialSnap(leftStick.x === 0 ? 0 : -leftStick.x); // Push Left Stick left -> yaw left (+1)
    const thrust = isArcade ? leftUp : rightUp;                        // Push cyclic stick up -> fly forward (+1)
    const strafe = rightStick.x;                                       // Push Right Stick right -> roll/strafe right (+1)
    const cameraPitch = 0; // Dedicated flight sticks prevent accidental camera drift while aiming

    // Stick-based menu up/down edge detection
    const stickMenuDir = leftStick.y < -0.55 ? -1 : leftStick.y > 0.55 ? 1 : 0;
    const stickMenuUp = stickMenuDir === -1 && this._prevStickMenuDir !== -1;
    const stickMenuDown = stickMenuDir === 1 && this._prevStickMenuDir !== 1;
    this._prevStickMenuDir = stickMenuDir;

    const fireCannon = r2 > FIRE_TRIGGER_THRESHOLD || isDown(PS_BUTTON.R2);
    const turboHeld = l2 > TURBO_TRIGGER_THRESHOLD || isDown(PS_BUTTON.L2);
    const acroHold = isDown(PS_BUTTON.L1);

    const s = this.state;
    s.layout = this._layout;
    s.thrust = thrust;
    s.strafe = strafe;
    s.yaw = yaw;
    s.vertical = vertical;
    s.cameraPitch = cameraPitch;
    s.l2 = l2;
    s.r2 = r2;
    s.analogCyclic = Math.abs(thrust) > 0 || Math.abs(strafe) > 0;
    s.hasActiveFlightInput =
      s.analogCyclic ||
      Math.abs(yaw) > 0 ||
      Math.abs(vertical) > 0 ||
      turboHeld ||
      fireCannon ||
      acroHold;

    // Held actions (triggers & left bumper — zero right-thumb conflict)
    s.fireCannon = fireCannon;
    s.turboHeld = turboHeld;
    s.acroHold = acroHold;

    // One-shot actions
    s.fireMissile = wasPressed(PS_BUTTON.R1);
    s.toggleGear = wasPressed(PS_BUTTON.CIRCLE);
    s.toggleFlightMode = wasPressed(PS_BUTTON.SQUARE);
    s.toggleViewMode = wasPressed(PS_BUTTON.TRIANGLE);
    s.toggleWeapons = wasPressed(PS_BUTTON.CROSS);
    s.toggleLayout = wasPressed(PS_BUTTON.DPAD_UP);
    s.toggleRotorSpool = wasPressed(PS_BUTTON.DPAD_DOWN);
    s.toggleMute = wasPressed(PS_BUTTON.DPAD_LEFT);
    s.toggleControls = wasPressed(PS_BUTTON.DPAD_RIGHT) || wasPressed(PS_BUTTON.TOUCHPAD);
    s.resetCamera = wasPressed(PS_BUTTON.R3) || wasPressed(PS_BUTTON.CREATE);
    s.pausePressed = wasPressed(PS_BUTTON.OPTIONS);

    // Menu / Pause / End-screen actions
    s.menuUp = wasPressed(PS_BUTTON.DPAD_UP) || stickMenuUp;
    s.menuDown = wasPressed(PS_BUTTON.DPAD_DOWN) || stickMenuDown;
    s.menuConfirm = wasPressed(PS_BUTTON.CROSS);
    s.menuBack = wasPressed(PS_BUTTON.CIRCLE);
    s.menuSecondary = wasPressed(PS_BUTTON.SQUARE);
    s.menuTertiary = wasPressed(PS_BUTTON.TRIANGLE);
    s.anyFaceOrStartPressed =
      wasPressed(PS_BUTTON.CROSS) ||
      wasPressed(PS_BUTTON.CIRCLE) ||
      wasPressed(PS_BUTTON.SQUARE) ||
      wasPressed(PS_BUTTON.TRIANGLE) ||
      wasPressed(PS_BUTTON.OPTIONS);

    return s;
  }

  /**
   * Feature-detected DualSense dual-rumble haptic feedback.
   * Fails silently on browsers without vibrationActuator support (e.g. Safari).
   */
  rumble({
    duration = 120,
    strongMagnitude = 0.4,
    weakMagnitude = 0.4,
    startDelay = 0,
    priority = 'normal',
  } = {}) {
    if (!this._connected) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (priority === 'continuous') {
      if (now < this._hapticsLockUntil || now - this._lastContinuousRumbleAt < 95) {
        return;
      }
      this._lastContinuousRumbleAt = now;
    } else if (priority === 'high') {
      this._hapticsLockUntil = now + Math.min(duration, 420);
    } else if (now < this._hapticsLockUntil) {
      return;
    }

    const gp = this._getFreshActiveGamepad();
    const actuator = gp && gp.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') {
      return;
    }

    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: Math.max(0, startDelay),
        duration: clamp(duration, 20, 1000),
        strongMagnitude: clamp(strongMagnitude, 0, 1),
        weakMagnitude: clamp(weakMagnitude, 0, 1),
      });
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // Silently ignore unsupported haptic effect errors
    }
  }

  rumbleCannon() {
    this.rumble({
      duration: 75,
      strongMagnitude: 0.14,
      weakMagnitude: 0.34,
      priority: 'continuous',
    });
  }

  rumbleMissile() {
    this.rumble({
      duration: 185,
      strongMagnitude: 0.58,
      weakMagnitude: 0.42,
      priority: 'high',
    });
  }

  rumbleTurbo(intensity = 0.5) {
    const t = clamp(intensity, 0.15, 1);
    this.rumble({
      duration: 110,
      strongMagnitude: 0.12 + t * 0.24,
      weakMagnitude: 0.08 + t * 0.16,
      priority: 'continuous',
    });
  }

  rumbleTouchdown(intensity = 0.45) {
    const t = clamp(intensity, 0.2, 1);
    this.rumble({
      duration: 130,
      strongMagnitude: 0.25 + t * 0.4,
      weakMagnitude: 0.12 + t * 0.2,
      priority: 'high',
    });
  }

  rumbleImpact(intensity = 0.6) {
    const t = clamp(intensity, 0.2, 1);
    this.rumble({
      duration: 160,
      strongMagnitude: 0.35 + t * 0.55,
      weakMagnitude: 0.3 + t * 0.45,
      priority: 'high',
    });
  }

  rumbleExplosion() {
    this.rumble({
      duration: 420,
      strongMagnitude: 1.0,
      weakMagnitude: 0.85,
      priority: 'high',
    });
  }

  clear() {
    this._resetInputs();
  }

  dispose() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this._onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', this._onGamepadDisconnected);
    }
    this._resetInputs();
  }
}
