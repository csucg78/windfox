import * as THREE from 'three';
import { ALT_CEILING_FEET, FEET_PER_WORLD_UNIT, MPH_PER_MPS } from '../core/constants.js';
import { MISSIONS, getNextPlayableMissionIndex } from '../missions/levels/index.js';
import { SegmentDisplay } from './SegmentDisplay.js';
import { TacticalRadar } from './TacticalRadar.js';
import { AttitudeHud } from './AttitudeHud.js';

const BOOST_BAR_COUNT = 16;
const ALT_PTR_BOTTOM_Y = 90;
const ALT_PTR_TOP_Y = 9;
const EMPTY_CONTACTS = [];

function formatGLoad(gVal) {
  const g = Number.isFinite(gVal) ? THREE.MathUtils.clamp(gVal, -9.9, 99.9) : 1.0;
  const rounded = Math.round(g * 10) / 10;
  const fixed = (Object.is(rounded, -0) ? 0 : rounded).toFixed(1);
  return fixed.length === 3 ? ` ${fixed}` : fixed;
}

/**
 * Manages the entire in-flight HUD, VFD/LED segmented readouts, AttitudeHud,
 * TacticalRadar, pooled 2D target markers, toast typewriter, gamepad status banner,
 * controls legend, and pause / crash / mission-complete overlays.
 */
export class HudController {
  constructor({ onTypeChar = null, callbacks = {} } = {}) {
    this._onTypeChar = onTypeChar;
    this._cb = callbacks;

    // Core DOM nodes
    this.hudEl = document.getElementById('hud');
    this.missionIntroOverlayEl = document.getElementById('mission-intro-overlay');
    this.missionIntroCodeEl = document.getElementById('mission-intro-code');
    this.missionIntroTitleEl = document.getElementById('mission-intro-title');
    this.hudBoostEl = document.getElementById('hud-boost');
    this.boostBarsContainer = document.getElementById('hud-boost-bars');
    this.hudMissionEl = document.getElementById('hud-mission');
    this.hudMissionTitleEl = document.getElementById('hud-mission-title');
    this.hudMissionTargetLabelEl = document.getElementById('hud-mission-target-label');
    this.hudTrucksTotalEl = document.getElementById('hud-trucks-total');
    this.hudHullRowEl = document.getElementById('hud-hull-row');
    this.hudHullFillEl = document.getElementById('hud-hull-fill');
    this.hudHullPctEl = document.getElementById('hud-hull-pct');
    this.hudRadarPanelEl = document.getElementById('hud-radar-panel');
    this.hudTargetsEl = document.getElementById('hud-targets');
    this.hudToastEl = document.getElementById('hud-toast');
    this.hudReticleEl = document.getElementById('hud-reticle');
    this.reticleStickEl = document.getElementById('reticle-stick');
    this.hudCompleteEl = document.getElementById('hud-complete');
    this.hudCompleteTitleEl = document.getElementById('hud-complete-title');
    this.hudCompleteSubEl = document.getElementById('hud-complete-sub');
    this.hudCompleteStatsEl = document.getElementById('hud-complete-stats');
    this.hudNextMissionBtnEl = document.getElementById('hud-next-mission-btn');
    this.hudReplayBtnEl = document.getElementById('hud-replay-btn');
    this.hudCrashEl = document.getElementById('hud-crash');
    this.hudCrashTitleEl = document.getElementById('hud-crash-title');
    this.hudCrashSubEl = document.getElementById('hud-crash-sub');
    this.hudCrashRetryBtnEl = document.getElementById('hud-crash-retry-btn');
    this.hudPauseEl = document.getElementById('hud-pause');
    this.hudPauseResumeBtnEl = document.getElementById('hud-pause-resume-btn');
    this.hudPausePadBtnEl = document.getElementById('hud-pause-pad-btn');
    this.hudPauseFullscreenBtnEl = document.getElementById('hud-pause-fullscreen-btn');
    this.hudPauseMenuBtnEl = document.getElementById('hud-pause-menu-btn');
    this.controlsPanelEl = document.getElementById('hud-controls');
    this.controlsCloseBtnEl = document.getElementById('hud-controls-close');
    this.controlsOpenBtnEl = document.getElementById('hud-controls-open');
    this.controlsModeBtnEl = document.getElementById('hud-controls-mode');
    this.controlsKbGroupEl = document.getElementById('hud-controls-kb');
    this.controlsPsGroupEl = document.getElementById('hud-controls-ps');
    this.psCtrlLStickEl = document.getElementById('ps-ctrl-lstick');
    this.psCtrlRStickEl = document.getElementById('ps-ctrl-rstick');
    this.psCtrlLayoutEl = document.getElementById('ps-ctrl-layout');
    this.gamepadBannerEl = document.getElementById('gamepad-status-banner');
    this.altPointerEl = document.getElementById('hud-alt-pointer');

    // Canvas HUD instruments
    this.tacticalRadar = new TacticalRadar(
      document.getElementById('hud-compass-canvas'),
      document.getElementById('hud-radar-canvas')
    );
    this.attitudeHud = new AttitudeHud(document.getElementById('hud-attitude-canvas'));

    // 16-segment turbo fuel bar
    this._boostBars = [];
    if (this.boostBarsContainer) {
      for (let i = 0; i < BOOST_BAR_COUNT; i++) {
        const bar = document.createElement('span');
        bar.className = 'boost-bar on';
        this.boostBarsContainer.appendChild(bar);
        this._boostBars.push(bar);
      }
    }

    // 15 segmented 1980s VFD/LED displays
    this._altDisplay = new SegmentDisplay(document.getElementById('hud-alt'), {
      mode: '7seg',
      length: 5,
      initialText: '00000',
    });
    this._spdDisplay = new SegmentDisplay(document.getElementById('hud-spd'), {
      mode: '7seg',
      length: 3,
      initialText: '000',
    });
    this._spdUnitDisplay = new SegmentDisplay(document.getElementById('hud-spd-unit'), {
      mode: '14seg',
      length: 4,
      initialText: 'MPH ',
    });
    this._hdgDisplay = new SegmentDisplay(document.getElementById('hud-hdg'), {
      mode: '7seg',
      length: 3,
      showDegreeDot: true,
      initialText: '000°',
    });
    this._modeDisplay = new SegmentDisplay(document.getElementById('hud-mode'), {
      mode: '14seg',
      length: 6,
      initialText: 'CRUISE',
    });
    this._gearDisplay = new SegmentDisplay(document.getElementById('hud-gear'), {
      mode: '14seg',
      length: 4,
      initialText: 'DOWN',
    });
    this._weapDisplay = new SegmentDisplay(document.getElementById('hud-weap'), {
      mode: '14seg',
      length: 6,
      initialText: 'STOWED',
    });
    this._rpmDisplay = new SegmentDisplay(document.getElementById('hud-rpm'), {
      mode: '7seg',
      length: 3,
      initialText: '348',
    });
    this._cadenceDisplay = new SegmentDisplay(document.getElementById('hud-cadence'), {
      mode: '14seg',
      length: 5,
      initialText: '24FPS',
    });
    this._boostPctDisplay = new SegmentDisplay(document.getElementById('hud-boost-pct'), {
      mode: '7seg',
      length: 3,
      initialText: '100',
    });
    this._boostStatusDisplay = new SegmentDisplay(document.getElementById('hud-boost-status'), {
      mode: '14seg',
      length: 7,
      initialText: 'STANDBY',
    });
    this._trucksRemDisplay = new SegmentDisplay(document.getElementById('hud-trucks-rem'), {
      mode: '7seg',
      length: 2,
      initialText: '06',
    });
    this._missionStatusDisplay = new SegmentDisplay(document.getElementById('hud-mission-status'), {
      mode: '14seg',
      length: 7,
      initialText: 'IN LAIR',
    });
    this._fltDisplay = new SegmentDisplay(document.getElementById('hud-flt'), {
      mode: '14seg',
      length: 4,
      initialText: 'SAS ',
    });
    this._gloadDisplay = new SegmentDisplay(document.getElementById('hud-gload'), {
      mode: '7seg',
      length: 3,
      initialText: ' 1.0',
    });

    this._segmentDisplays = [
      this._altDisplay,
      this._spdDisplay,
      this._spdUnitDisplay,
      this._hdgDisplay,
      this._modeDisplay,
      this._gearDisplay,
      this._weapDisplay,
      this._rpmDisplay,
      this._cadenceDisplay,
      this._boostPctDisplay,
      this._boostStatusDisplay,
      this._trucksRemDisplay,
      this._missionStatusDisplay,
      this._fltDisplay,
      this._gloadDisplay,
    ];

    // Pooled 2D target brackets
    this._markerNodes = new Map();
    this._markerNodeList = [];
    this._activeMarkerIds = new Set();

    // Dirty-checked DOM state caches
    this._controlsVisible = true;
    this._controlsLegendMode = 'kb';
    this._gamepadBannerTimer = null;
    this._toastTypeTimer = null;
    this._lastAltPtrY = -1;
    this._lastLitBars = -1;
    this._lastEmerged = null;
    this._lastToastVisible = null;
    this._lastToastText = '';
    this._lastCompleteVisible = null;
    this._lastCompleteStats = '';
    this._lastCrashVisible = null;
    this._lastHullWidth = '';
    this._lastHullText = '';
    this._lastHullLow = null;
    this._lastTurboCls = false;
    this._lastWeapCls = false;
    this._lastCockpitCls = false;
    this._lastCrashCls = false;
    this._lastDmgFlashCls = false;
    this._lastAcroCls = false;
    this._lastHighGCls = false;
    this._lastMouseCyclicCls = false;
    this._lastReticleStickTransform = '';
    this._lastBoostLockedCls = false;
    this._lastBoostLowCls = false;
    this._lastBoostEmptyCls = false;
    this._lastBoostRefuelCls = false;
    this._lastMissionLockedCls = false;
    this._lastMissionCompleteCls = false;
    this._lastReticleHitCls = false;
    this._lastReticleLockingCls = false;
    this._lastReticleLockedCls = false;
    this._lastReticleOverheatCls = false;

    this._bindButtons();
  }

  getInteractiveIgnoreElements() {
    return [
      this.controlsCloseBtnEl,
      this.controlsOpenBtnEl,
      this.controlsModeBtnEl,
      this.hudNextMissionBtnEl,
      this.hudReplayBtnEl,
      this.hudCrashRetryBtnEl,
    ].filter(Boolean);
  }

  _bindButtons() {
    this._listeners = [];
    const on = (el, type, fn) => {
      if (!el) return;
      el.addEventListener(type, fn);
      this._listeners.push([el, type, fn]);
    };

    on(this.hudPauseResumeBtnEl, 'click', () => this._cb.onResume?.());
    on(this.hudPausePadBtnEl, 'click', () => this._cb.onToggleGamepadLayout?.());
    on(this.hudPauseFullscreenBtnEl, 'click', () => this._cb.onToggleFullscreen?.());
    on(this.hudPauseMenuBtnEl, 'click', () => this._cb.onOpenMenu?.());
    on(this.hudNextMissionBtnEl, 'click', (e) => {
      e.stopPropagation();
      this._cb.onLaunchNextMission?.();
    });
    on(this.hudReplayBtnEl, 'click', (e) => {
      e.stopPropagation();
      this._cb.onOpenMenu?.();
    });
    on(this.hudCrashRetryBtnEl, 'click', (e) => {
      e.stopPropagation();
      this._cb.onRelaunchFromLair?.();
    });
    on(this.controlsCloseBtnEl, 'click', (e) => {
      e.stopPropagation();
      this.setControlsVisible(false);
    });
    on(this.controlsOpenBtnEl, 'click', (e) => {
      e.stopPropagation();
      this.setControlsVisible(true);
    });
    on(this.controlsModeBtnEl, 'click', (e) => {
      e.stopPropagation();
      this.setControlsLegendMode(this._controlsLegendMode === 'ps' ? 'kb' : 'ps');
    });
  }

  resize(width, height) {
    this.attitudeHud.resize(width, height);
    this.tacticalRadar.resize();
  }

  syncFullscreenButton(supported, active) {
    if (!this.hudPauseFullscreenBtnEl) return;
    this.hudPauseFullscreenBtnEl.style.display = supported ? '' : 'none';
    this.hudPauseFullscreenBtnEl.textContent = active ? 'FULLSCREEN: ON' : 'FULLSCREEN: OFF';
  }

  syncGamepadLayout(layout) {
    const isArcade = layout === 'arcade';
    if (this.hudPausePadBtnEl) {
      this.hudPausePadBtnEl.textContent = isArcade
        ? 'GAMEPAD: ARCADE (EASY) (△)'
        : 'GAMEPAD: PILOT (MODE 2) (△)';
    }
    if (this.psCtrlLStickEl) {
      this.psCtrlLStickEl.innerHTML = isArcade
        ? '<kbd>L-STICK</kbd> FLY/TURN'
        : '<kbd>L-STICK</kbd> ALT/YAW';
    }
    if (this.psCtrlRStickEl) {
      this.psCtrlRStickEl.innerHTML = isArcade
        ? '<kbd>R-STICK</kbd> ALT/ROLL'
        : '<kbd>R-STICK</kbd> FLY/ROLL';
    }
    if (this.psCtrlLayoutEl) {
      this.psCtrlLayoutEl.innerHTML = isArcade
        ? '<kbd>D↑</kbd> PAD: ARCADE'
        : '<kbd>D↑</kbd> PAD: PILOT';
    }
  }

  setControlsVisible(visible) {
    this._controlsVisible = Boolean(visible);
    if (this.controlsPanelEl) {
      this.controlsPanelEl.classList.toggle('is-hidden', !this._controlsVisible);
    }
    if (this.controlsOpenBtnEl) {
      this.controlsOpenBtnEl.classList.toggle('is-hidden', this._controlsVisible);
    }
  }

  toggleControlsVisible() {
    this.setControlsVisible(!this._controlsVisible);
  }

  setControlsLegendMode(mode) {
    this._controlsLegendMode = mode === 'ps' ? 'ps' : 'kb';
    const isPs = this._controlsLegendMode === 'ps';
    if (this.controlsKbGroupEl) {
      this.controlsKbGroupEl.classList.toggle('is-hidden', isPs);
    }
    if (this.controlsPsGroupEl) {
      this.controlsPsGroupEl.classList.toggle('is-hidden', !isPs);
    }
    if (this.controlsModeBtnEl) {
      this.controlsModeBtnEl.textContent = isPs ? 'KB' : 'PS5';
      this.controlsModeBtnEl.title = isPs
        ? 'Switch to Keyboard controls'
        : 'Switch to DualSense controls';
    }
    if (this.controlsOpenBtnEl) {
      this.controlsOpenBtnEl.innerHTML = isPs ? '<kbd>D→</kbd> PS5' : '<kbd>~</kbd> KEYS';
    }
  }

  showGamepadBanner(message, connected) {
    if (!this.gamepadBannerEl) return;
    if (this._gamepadBannerTimer !== null) {
      clearTimeout(this._gamepadBannerTimer);
      this._gamepadBannerTimer = null;
    }
    this.gamepadBannerEl.textContent = message;
    this.gamepadBannerEl.classList.toggle('is-disconnected', !connected);
    this.gamepadBannerEl.classList.remove('is-hidden');
    this._gamepadBannerTimer = setTimeout(() => {
      this.gamepadBannerEl.classList.add('is-hidden');
      this._gamepadBannerTimer = null;
    }, 3200);
  }

  setPausedOverlay(visible) {
    if (this.hudPauseEl) {
      this.hudPauseEl.classList.toggle('is-hidden', !visible);
    }
  }

  setMouseCyclicClass(enabled) {
    const next = Boolean(enabled);
    if (this.hudEl && this._lastMouseCyclicCls !== next) {
      this._lastMouseCyclicCls = next;
      this.hudEl.classList.toggle('mouse-cyclic', next);
    }
  }

  showMissionIntro(missionMeta) {
    if (this.hudEl) {
      this.hudEl.classList.add('is-intro-cinematic');
    }
    if (this.missionIntroCodeEl) {
      this.missionIntroCodeEl.textContent = (missionMeta && missionMeta.code) || '';
    }
    if (this.missionIntroTitleEl) {
      this.missionIntroTitleEl.textContent = (missionMeta && missionMeta.title) || '';
    }
    if (this.missionIntroOverlayEl) {
      this.missionIntroOverlayEl.setAttribute('aria-hidden', 'false');
      this.missionIntroOverlayEl.classList.add('is-visible');
    }
  }

  hideMissionIntro() {
    if (this.missionIntroOverlayEl) {
      this.missionIntroOverlayEl.classList.remove('is-visible');
      this.missionIntroOverlayEl.setAttribute('aria-hidden', 'true');
    }
    if (this.hudEl) {
      this.hudEl.classList.remove('is-intro-cinematic');
    }
  }

  resetOverlayCache() {
    this._lastCrashVisible = null;
    this._lastCompleteVisible = null;
    if (this.hudCompleteEl) {
      this.hudCompleteEl.classList.add('is-hidden');
    }
    if (this.hudCrashEl) {
      this.hudCrashEl.classList.add('is-hidden');
    }
  }

  cancelToastTypewriter() {
    if (this._toastTypeTimer !== null) {
      clearInterval(this._toastTypeTimer);
      this._toastTypeTimer = null;
    }
  }

  _typewriteToast(text, msPerChar = 24) {
    this.cancelToastTypewriter();
    if (!this.hudToastEl) return;
    if (!text) {
      this.hudToastEl.textContent = '';
      return;
    }
    this.hudToastEl.textContent = '';
    let i = 0;
    this._toastTypeTimer = setInterval(() => {
      const ch = text[i++];
      this.hudToastEl.textContent += ch;
      this._onTypeChar?.(ch, 0.065);
      if (i >= text.length) {
        this.cancelToastTypewriter();
      }
    }, msPerChar);
  }

  _getMarkerNode(id) {
    let entry = this._markerNodes.get(id);
    if (entry) return entry;
    const el = document.createElement('div');
    el.className = 'target-marker';
    el.innerHTML =
      '<div class="target-diamond"></div>' +
      '<div class="target-chevron"></div>' +
      '<div class="target-tag"></div>' +
      '<div class="target-hp"><div class="target-hp-fill"></div></div>';
    if (this.hudTargetsEl) {
      this.hudTargetsEl.appendChild(el);
    }
    entry = {
      id,
      el,
      chevron: el.querySelector('.target-chevron'),
      tag: el.querySelector('.target-tag'),
      hpFill: el.querySelector('.target-hp-fill'),
      lastDisplay: '',
      lastTransform: '',
      lastTag: '',
      lastHpWidth: '',
      lastLocked: false,
      lastAA: false,
      lastOffscreen: false,
      lastChevronRot: '',
    };
    this._markerNodes.set(id, entry);
    this._markerNodeList.push(entry);
    return entry;
  }

  updateRadar(dt, heliState, mission) {
    const emerged = Boolean(heliState.hasExitedLair);
    this.tacticalRadar.update(
      dt,
      heliState,
      emerged ? mission.getRadarContacts() : EMPTY_CONTACTS,
      undefined,
      emerged
    );
  }

  updateAttitude(dt, heliState, viewMode) {
    this.attitudeHud.update(dt, heliState, viewMode);
  }

  update({
    airwolfState,
    mission,
    camera,
    viewportWidth,
    viewportHeight,
    viewMode,
    mouseCyclicEnabled = false,
    mouseStickX = 0,
    mouseStickY = 0,
  }) {
    const {
      position,
      yaw,
      turbo,
      turboBlockedByGear,
      gearSpinOut = false,
      turboFuel,
      refueling,
      speed,
      gearDown,
      gearProgress,
      weaponsOut,
      rotorRpm,
      discrete24fps,
      crashed,
      hull,
      maxHull,
      damageFlashTimer,
      flightMode = 'sas',
      gLoad = 1.0,
      hasExitedLair,
      hammerhead,
      hammerheadDir,
    } = airwolfState;

    const altFeet = Math.min(99999, Math.max(0, Math.round(position.y * FEET_PER_WORLD_UNIT)));
    const mph = Math.min(999, Math.round(speed * MPH_PER_MPS));
    const headingDeg = (Math.round((((-yaw * 180) / Math.PI) % 360 + 360) % 360)) % 360;

    this._altDisplay.setText(String(altFeet).padStart(5, '0'));
    if (this.altPointerEl) {
      const altRatio = Math.min(1, Math.max(0, altFeet / ALT_CEILING_FEET));
      const altNorm = Math.pow(altRatio, 0.45);
      const ptrY =
        Math.round((ALT_PTR_BOTTOM_Y - altNorm * (ALT_PTR_BOTTOM_Y - ALT_PTR_TOP_Y)) * 10) / 10;
      if (ptrY !== this._lastAltPtrY) {
        this._lastAltPtrY = ptrY;
        this.altPointerEl.style.transform = `translate3d(0, ${ptrY}px, 0)`;
      }
    }

    this._spdDisplay.setText(String(mph).padStart(3, '0'));
    this._spdUnitDisplay.setText('MPH ');
    this._hdgDisplay.setText(`${String(headingDeg).padStart(3, '0')}°`);
    this._modeDisplay.setText(
      crashed ? 'CRASH ' : gearSpinOut ? 'SPIN! ' : turbo ? 'TURBO ' : 'CRUISE'
    );
    this._gearDisplay.setText(gearDown ? 'DOWN' : 'UP  ');
    this._weapDisplay.setText(weaponsOut ? 'ARMED ' : 'STOWED');
    this._rpmDisplay.setText(String(Math.round(rotorRpm)).padStart(3, '0'));
    this._cadenceDisplay.setText(discrete24fps ? '24FPS' : '60+  ');
    this._fltDisplay.setText(flightMode === 'acro' ? 'ACRO' : 'SAS ');
    this._gloadDisplay.setText(formatGLoad(gLoad));

    const fuelPct = Math.round(turboFuel * 100);
    const litBars = turboFuel <= 0 ? 0 : Math.max(1, Math.ceil(turboFuel * BOOST_BAR_COUNT));
    if (litBars !== this._lastLitBars) {
      this._lastLitBars = litBars;
      for (let i = 0; i < this._boostBars.length; i++) {
        this._boostBars[i].classList.toggle('on', i < litBars);
      }
    }
    this._boostPctDisplay.setText(String(fuelPct).padStart(3, '0'));
    const gearLocked = gearDown || gearProgress > 0.1;
    this._boostStatusDisplay.setText(
      gearSpinOut
        ? 'SPINOUT'
        : turbo
          ? 'BURNING'
          : refueling
            ? 'RESTOCK'
            : turboFuel <= 0
              ? 'DEPLETE'
              : gearLocked
                ? 'GEAR DN'
                : 'STANDBY'
    );

    const isCockpit = viewMode === 'cockpit';
    const isCrashedBool = Boolean(crashed);
    const isDmgFlash = damageFlashTimer > 0 && !crashed;
    const isAcroMode = flightMode === 'acro';
    const isHighG = !crashed && (gLoad >= 3.0 || gLoad <= -0.4);

    if (this.hudEl) {
      if (turbo !== this._lastTurboCls) {
        this._lastTurboCls = turbo;
        this.hudEl.classList.toggle('turbo-active', turbo);
      }
      if (weaponsOut !== this._lastWeapCls) {
        this._lastWeapCls = weaponsOut;
        this.hudEl.classList.toggle('weapons-armed', weaponsOut);
      }
      if (isCockpit !== this._lastCockpitCls) {
        this._lastCockpitCls = isCockpit;
        this.hudEl.classList.toggle('cockpit-view', isCockpit);
      }
      if (isCrashedBool !== this._lastCrashCls) {
        this._lastCrashCls = isCrashedBool;
        this.hudEl.classList.toggle('is-crashed', isCrashedBool);
      }
      if (isDmgFlash !== this._lastDmgFlashCls) {
        this._lastDmgFlashCls = isDmgFlash;
        this.hudEl.classList.toggle('damage-flash', isDmgFlash);
      }
      if (isAcroMode !== this._lastAcroCls) {
        this._lastAcroCls = isAcroMode;
        this.hudEl.classList.toggle('acro-mode', isAcroMode);
      }
      if (isHighG !== this._lastHighGCls) {
        this._lastHighGCls = isHighG;
        this.hudEl.classList.toggle('high-g', isHighG);
      }
      if (mouseCyclicEnabled !== this._lastMouseCyclicCls) {
        this._lastMouseCyclicCls = mouseCyclicEnabled;
        this.hudEl.classList.toggle('mouse-cyclic', mouseCyclicEnabled);
      }
    }

    if (this.reticleStickEl) {
      const stickTransform = mouseCyclicEnabled
        ? `translate3d(${(mouseStickX * 26).toFixed(1)}px, ${(-mouseStickY * 26).toFixed(1)}px, 0)`
        : 'translate3d(0px, 0px, 0)';
      if (stickTransform !== this._lastReticleStickTransform) {
        this._lastReticleStickTransform = stickTransform;
        this.reticleStickEl.style.transform = stickTransform;
      }
    }

    const hullPctVal = Math.max(0, Math.round((hull / (maxHull || 100)) * 100));
    const hullWidthStr = `${hullPctVal}%`;
    if (this.hudHullFillEl && hullWidthStr !== this._lastHullWidth) {
      this._lastHullWidth = hullWidthStr;
      this.hudHullFillEl.style.width = hullWidthStr;
    }
    if (this.hudHullPctEl && hullWidthStr !== this._lastHullText) {
      this._lastHullText = hullWidthStr;
      this.hudHullPctEl.textContent = hullWidthStr;
    }
    const hullLow = hullPctVal <= 35;
    if (this.hudHullRowEl && hullLow !== this._lastHullLow) {
      this._lastHullLow = hullLow;
      this.hudHullRowEl.classList.toggle('hull-low', hullLow);
    }

    if (this.hudBoostEl) {
      const boostLocked = Boolean(turboBlockedByGear);
      const boostLow = turboFuel <= 0.25 && turboFuel > 0 && !refueling;
      const boostEmpty = turboFuel <= 0;
      if (boostLocked !== this._lastBoostLockedCls) {
        this._lastBoostLockedCls = boostLocked;
        this.hudBoostEl.classList.toggle('boost-locked', boostLocked);
      }
      if (boostLow !== this._lastBoostLowCls) {
        this._lastBoostLowCls = boostLow;
        this.hudBoostEl.classList.toggle('boost-low', boostLow);
      }
      if (boostEmpty !== this._lastBoostEmptyCls) {
        this._lastBoostEmptyCls = boostEmpty;
        this.hudBoostEl.classList.toggle('boost-empty', boostEmpty);
      }
      if (refueling !== this._lastBoostRefuelCls) {
        this._lastBoostRefuelCls = refueling;
        this.hudBoostEl.classList.toggle('boost-refuel', refueling);
      }
    }

    // Tactical Radar & 2D target brackets visibility (hidden inside Lair)
    const emerged = Boolean(hasExitedLair);
    if (emerged !== this._lastEmerged) {
      this._lastEmerged = emerged;
      if (this.hudRadarPanelEl) {
        this.hudRadarPanelEl.classList.toggle('is-hidden', !emerged);
      }
      if (this.hudTargetsEl) {
        this.hudTargetsEl.classList.toggle('is-hidden', !emerged);
      }
    }

    const hudMission = mission.getHudState(camera, viewportWidth, viewportHeight);
    const isFreeFlight = hudMission.mode === 'freeflight';
    const isSkyDrifter = hudMission.mode === 'skydrifter';
    const isLevel2 = hudMission.mode === 'level2';
    const isCello = hudMission.mode === 'cello';
    const missionFailed = Boolean(hudMission.failed);
    const missionTitleText = hudMission.missionTitle;
    const targetLabelText = hudMission.targetLabel;
    const trucksTotalText = isCello ? '%' : isFreeFlight ? 'RECON' : `/ ${hudMission.totalTargets}`;

    if (this.hudMissionTitleEl && this.hudMissionTitleEl.textContent !== missionTitleText) {
      this.hudMissionTitleEl.textContent = missionTitleText;
    }
    if (this.hudMissionTargetLabelEl && this.hudMissionTargetLabelEl.textContent !== targetLabelText) {
      this.hudMissionTargetLabelEl.textContent = targetLabelText;
    }
    if (this.hudTrucksTotalEl && this.hudTrucksTotalEl.textContent !== trucksTotalText) {
      this.hudTrucksTotalEl.textContent = trucksTotalText;
    }
    this._trucksRemDisplay.setText(
      isFreeFlight
        ? '--'
        : isCello
          ? String(Math.min(99, Math.round((hudMission.celloIntimidation || 0) * 100))).padStart(2, '0')
          : String(hudMission.remainingTargets).padStart(2, '0')
    );
    this._missionStatusDisplay.setText(
      crashed
        ? 'MAYDAY '
        : missionFailed
          ? 'FAILED '
          : !emerged
            ? 'IN LAIR'
            : isFreeFlight
              ? 'RECON  '
              : hudMission.complete
                ? isCello
                  ? 'FLED   '
                  : 'CLEARED'
                : isCello
                  ? hudMission.celloPhase === 'abandoning'
                    ? 'BAILING'
                    : hudMission.celloPhase === 'blocking'
                      ? 'STOPPNG'
                      : (hudMission.celloIntimidation || 0) >= 0.75
                        ? 'BLOCK! '
                        : 'CHASE  '
                  : hudMission.locked
                    ? 'LOCKED '
                    : 'HUNTING'
    );

    if (this.hudMissionEl) {
      const missionLocked =
        emerged && hudMission.locked && !hudMission.complete && !missionFailed && !crashed;
      if (missionLocked !== this._lastMissionLockedCls) {
        this._lastMissionLockedCls = missionLocked;
        this.hudMissionEl.classList.toggle('is-locked', missionLocked);
      }
      if (hudMission.complete !== this._lastMissionCompleteCls) {
        this._lastMissionCompleteCls = hudMission.complete;
        this.hudMissionEl.classList.toggle('is-complete', hudMission.complete);
      }
    }

    if (this.hudReticleEl) {
      const retHit = hudMission.hitMarkerTimer > 0;
      const retLocking = !crashed && !missionFailed && hudMission.lockProgress > 0.05 && !hudMission.locked;
      const retLocked = !crashed && !missionFailed && hudMission.locked;
      const retOverheat = hudMission.gunOverheated;
      if (retHit !== this._lastReticleHitCls) {
        this._lastReticleHitCls = retHit;
        this.hudReticleEl.classList.toggle('hit-flash', retHit);
      }
      if (retLocking !== this._lastReticleLockingCls) {
        this._lastReticleLockingCls = retLocking;
        this.hudReticleEl.classList.toggle('is-locking', retLocking);
      }
      if (retLocked !== this._lastReticleLockedCls) {
        this._lastReticleLockedCls = retLocked;
        this.hudReticleEl.classList.toggle('is-locked', retLocked);
      }
      if (retOverheat !== this._lastReticleOverheatCls) {
        this._lastReticleOverheatCls = retOverheat;
        this.hudReticleEl.classList.toggle('is-overheat', retOverheat);
      }
    }

    if (this.hudToastEl) {
      const showKillToast =
        !crashed && !missionFailed && hudMission.killMessageTimer > 0 && !hudMission.complete;
      const showHammerheadToast =
        !crashed && !missionFailed && Boolean(hammerhead) && !hudMission.complete;
      const showToast = showKillToast || showHammerheadToast;
      const toastText = showKillToast
        ? hudMission.killMessage
        : showHammerheadToast
          ? hammerheadDir > 0
            ? 'HAMMERHEAD LEFT'
            : 'HAMMERHEAD RIGHT'
          : '';
      if (showToast !== this._lastToastVisible) {
        this._lastToastVisible = showToast;
        this.hudToastEl.classList.toggle('is-hidden', !showToast);
        if (!showToast) {
          this.cancelToastTypewriter();
          this._lastToastText = '';
        }
      }
      if (showToast && toastText !== this._lastToastText) {
        this._lastToastText = toastText;
        this._typewriteToast(toastText);
      }
    }

    if (this.hudCompleteEl) {
      const isComplete = !crashed && !missionFailed && Boolean(hudMission.complete);
      if (isComplete !== this._lastCompleteVisible) {
        this._lastCompleteVisible = isComplete;
        this.hudCompleteEl.classList.toggle('is-hidden', !isComplete);
        if (isComplete) {
          if (this.hudCompleteTitleEl) {
            this.hudCompleteTitleEl.textContent = missionTitleText;
          }
          if (this.hudCompleteSubEl) {
            this.hudCompleteSubEl.textContent = isSkyDrifter
              ? 'SPY BALLOON & RECOVERY CONVOY ELIMINATED'
              : isCello
                ? "STRINGFELLOW'S CELLO RECOVERED INTACT"
                : isLevel2
                  ? '101 FC RADIO BODY NEUTRALIZED'
                  : 'CONVOY DESTROYED';
          }
          if (this.hudNextMissionBtnEl) {
            const nextIdx = getNextPlayableMissionIndex(hudMission.mode);
            const hasNext = nextIdx >= 0;
            this.hudNextMissionBtnEl.classList.toggle('is-hidden', !hasNext);
            if (hasNext) {
              this.hudNextMissionBtnEl.textContent = `NEXT: ${MISSIONS[nextIdx].title} (N)`;
            }
          }
        }
      }
      if (isComplete && this.hudCompleteStatsEl) {
        const totalSec = Math.floor(hudMission.elapsedTime);
        const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
        const secs = String(totalSec % 60).padStart(2, '0');
        const statsText = isSkyDrifter
          ? `BALLOON + 4 RECOVERY TRUCKS DESTROYED · TIME: ${mins}:${secs}`
          : isCello
            ? `THIEF FLED INTO FOREST · CELLO INTEGRITY: ${hudMission.celloIntegrity ?? 100}% · TIME: ${mins}:${secs}`
            : isLevel2
              ? `TARGET NEUTRALIZED: 101 FC RADIO BODY · TIME: ${mins}:${secs}`
              : `ILLEGAL GPUS VAPORIZED: ${hudMission.chipsVaporized.toLocaleString()} · TIME: ${mins}:${secs}`;
        if (statsText !== this._lastCompleteStats) {
          this._lastCompleteStats = statsText;
          this.hudCompleteStatsEl.textContent = statsText;
        }
      }
    }

    if (this.hudCrashEl) {
      const isEnded = Boolean(crashed || missionFailed);
      if (isEnded !== this._lastCrashVisible) {
        this._lastCrashVisible = isEnded;
        this.hudCrashEl.classList.toggle('is-hidden', !isEnded);
      }
      if (isEnded) {
        const showFailReason = missionFailed && !crashed;
        if (this.hudCrashTitleEl) {
          const titleStr = showFailReason ? 'MISSION FAILED' : 'AIRWOLF DESTROYED';
          if (this.hudCrashTitleEl.textContent !== titleStr) {
            this.hudCrashTitleEl.textContent = titleStr;
          }
        }
        if (this.hudCrashSubEl) {
          if (showFailReason) {
            const reasonStr = hudMission.failReason || "STRINGFELLOW'S CELLO DESTROYED";
            if (this.hudCrashSubEl.textContent !== reasonStr) {
              this.hudCrashSubEl.textContent = reasonStr;
            }
            this.hudCrashSubEl.classList.remove('is-hidden');
          } else {
            this.hudCrashSubEl.classList.add('is-hidden');
          }
        }
        if (this.hudCrashRetryBtnEl) {
          const retryLabel =
            showFailReason || isCello ? 'RETRY MISSION (P)' : 'RELAUNCH FROM LAIR (P)';
          if (this.hudCrashRetryBtnEl.textContent !== retryLabel) {
            this.hudCrashRetryBtnEl.textContent = retryLabel;
          }
        }
      }
    }

    this._activeMarkerIds.clear();
    for (let i = 0; i < hudMission.markers.length; i++) {
      const m = hudMission.markers[i];
      this._activeMarkerIds.add(m.id);
      const node = this._getMarkerNode(m.id);
      if (node.lastDisplay !== 'block') {
        node.lastDisplay = 'block';
        node.el.style.display = 'block';
      }
      const transformStr = `translate3d(${m.sx.toFixed(1)}px, ${m.sy.toFixed(1)}px, 0)`;
      if (transformStr !== node.lastTransform) {
        node.lastTransform = transformStr;
        node.el.style.transform = transformStr;
      }
      if (m.isLocked !== node.lastLocked) {
        node.lastLocked = m.isLocked;
        node.el.classList.toggle('is-locked', m.isLocked);
      }
      const isAA = Boolean(m.isAA);
      if (isAA !== node.lastAA) {
        node.lastAA = isAA;
        node.el.classList.toggle('is-aa', isAA);
      }
      const offscreen = !m.onScreen;
      if (offscreen !== node.lastOffscreen) {
        node.lastOffscreen = offscreen;
        node.el.classList.toggle('is-offscreen', offscreen);
      }
      if (offscreen) {
        const deg = ((m.edgeAngle * 180) / Math.PI + 45).toFixed(1);
        const rotStr = `rotate(${deg}deg)`;
        if (rotStr !== node.lastChevronRot) {
          node.lastChevronRot = rotStr;
          node.chevron.style.transform = rotStr;
        }
      }
      const tagStr = m.label || (m.isLocked ? `LOCK ${m.distMeters}M` : `${m.distMeters}M`);
      if (tagStr !== node.lastTag) {
        node.lastTag = tagStr;
        node.tag.textContent = tagStr;
      }
      const hpStr = `${Math.round(m.hpRatio * 100)}%`;
      if (hpStr !== node.lastHpWidth) {
        node.lastHpWidth = hpStr;
        node.hpFill.style.width = hpStr;
      }
    }
    for (let i = 0; i < this._markerNodeList.length; i++) {
      const node = this._markerNodeList[i];
      if (!this._activeMarkerIds.has(node.id) && node.lastDisplay !== 'none') {
        node.lastDisplay = 'none';
        node.el.style.display = 'none';
      }
    }
  }

  dispose() {
    this.cancelToastTypewriter();
    if (this._gamepadBannerTimer !== null) {
      clearTimeout(this._gamepadBannerTimer);
      this._gamepadBannerTimer = null;
    }
    for (let i = 0; i < this._listeners.length; i++) {
      const [el, type, fn] = this._listeners[i];
      el.removeEventListener(type, fn);
    }
    this._listeners.length = 0;
    for (let i = 0; i < this._segmentDisplays.length; i++) {
      this._segmentDisplays[i].dispose();
    }
    this._markerNodes.clear();
    this._markerNodeList.length = 0;
    if (this.hudTargetsEl) {
      this.hudTargetsEl.innerHTML = '';
    }
  }
}
