import * as THREE from 'three';
import { createDesertWorld, SUN_DIRECTION } from './terrain.js';
import { createWindFox } from './helicopter.js';
import { SegmentDisplay } from './SegmentDisplay.js';
import { WindFoxAudio } from './WindFoxAudio.js';
import { createLevel1Mission } from './mission.js';
import { TacticalRadar } from './TacticalRadar.js';

const canvas = document.getElementById('game-canvas');
const hudEl = document.getElementById('hud');
const hudBoostEl = document.getElementById('hud-boost');
const boostBarsContainer = document.getElementById('hud-boost-bars');
const hudMissionEl = document.getElementById('hud-mission');
const hudHullRowEl = document.getElementById('hud-hull-row');
const hudHullFillEl = document.getElementById('hud-hull-fill');
const hudHullPctEl = document.getElementById('hud-hull-pct');
const hudRadarPanelEl = document.getElementById('hud-radar-panel');
const hudTargetsEl = document.getElementById('hud-targets');
const hudToastEl = document.getElementById('hud-toast');
const hudReticleEl = document.getElementById('hud-reticle');
const hudCompleteEl = document.getElementById('hud-complete');
const hudCompleteStatsEl = document.getElementById('hud-complete-stats');
const hudReplayBtnEl = document.getElementById('hud-replay-btn');
const hudCrashEl = document.getElementById('hud-crash');
const hudCrashReasonEl = document.getElementById('hud-crash-reason');
const hudCrashStatsEl = document.getElementById('hud-crash-stats');
const hudCrashRetryBtnEl = document.getElementById('hud-crash-retry-btn');
const controlsPanelEl = document.getElementById('hud-controls');
const controlsCloseBtnEl = document.getElementById('hud-controls-close');
const controlsOpenBtnEl = document.getElementById('hud-controls-open');
const levelScreenEl = document.getElementById('level-screen');
const levelCodeEl = document.getElementById('level-code');
const levelTitleEl = document.getElementById('level-title');
const levelSectorEl = document.getElementById('level-sector');
const levelSummaryEl = document.getElementById('level-summary');
const levelGoalsEl = document.getElementById('level-goals');
const levelPromptEl = document.getElementById('level-prompt');
const cockpitAudio = new WindFoxAudio();
const tacticalRadar = new TacticalRadar(
  document.getElementById('hud-compass-canvas'),
  document.getElementById('hud-radar-canvas')
);

const BOOST_BAR_COUNT = 16;
const boostBars = [];
for (let i = 0; i < BOOST_BAR_COUNT; i++) {
  const bar = document.createElement('span');
  bar.className = 'boost-bar on';
  boostBarsContainer.appendChild(bar);
  boostBars.push(bar);
}

// Segmented 1980s VFD/LED displays
const altDisplay = new SegmentDisplay(document.getElementById('hud-alt'), {
  mode: '7seg',
  length: 4,
  initialText: '0000',
});
const spdDisplay = new SegmentDisplay(document.getElementById('hud-spd'), {
  mode: '7seg',
  length: 3,
  initialText: '000',
});
const spdUnitDisplay = new SegmentDisplay(document.getElementById('hud-spd-unit'), {
  mode: '14seg',
  length: 4,
  initialText: 'MPH ',
});
const hdgDisplay = new SegmentDisplay(document.getElementById('hud-hdg'), {
  mode: '7seg',
  length: 3,
  showDegreeDot: true,
  initialText: '000°',
});
const modeDisplay = new SegmentDisplay(document.getElementById('hud-mode'), {
  mode: '14seg',
  length: 6,
  initialText: 'CRUISE',
});
const gearDisplay = new SegmentDisplay(document.getElementById('hud-gear'), {
  mode: '14seg',
  length: 4,
  initialText: 'DOWN',
});
const weapDisplay = new SegmentDisplay(document.getElementById('hud-weap'), {
  mode: '14seg',
  length: 6,
  initialText: 'STOWED',
});
const rpmDisplay = new SegmentDisplay(document.getElementById('hud-rpm'), {
  mode: '7seg',
  length: 3,
  initialText: '348',
});
const cadenceDisplay = new SegmentDisplay(document.getElementById('hud-cadence'), {
  mode: '14seg',
  length: 5,
  initialText: '24FPS',
});
const boostPctDisplay = new SegmentDisplay(document.getElementById('hud-boost-pct'), {
  mode: '7seg',
  length: 3,
  initialText: '100',
});
const boostStatusDisplay = new SegmentDisplay(document.getElementById('hud-boost-status'), {
  mode: '14seg',
  length: 7,
  initialText: 'STANDBY',
});
const trucksRemDisplay = new SegmentDisplay(document.getElementById('hud-trucks-rem'), {
  mode: '7seg',
  length: 2,
  initialText: '15',
});
const missionStatusDisplay = new SegmentDisplay(document.getElementById('hud-mission-status'), {
  mode: '14seg',
  length: 7,
  initialText: 'IN LAIR',
});

// Renderer setup
let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewportWidth, viewportHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

// Scene & camera (0.5m near plane outside for crisp depth precision; 0.06m in cockpit)
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.5,
  2400
);

// Procedural desert sunset environment map so metallic Bell 222A hull & alloy reflect warm light
function applySunsetEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 16;
  skyCanvas.height = 128;
  const ctx = skyCanvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, skyCanvas.height);
  grad.addColorStop(0.0, '#1e1138');
  grad.addColorStop(0.4, '#7d2a56');
  grad.addColorStop(0.55, '#ff9f4d');
  grad.addColorStop(0.7, '#753827');
  grad.addColorStop(1.0, '#2b1615');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, skyCanvas.width, skyCanvas.height);

  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide });
  const envDome = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(envDome);

  // Directional HDR sunset hotspot on the PMREM sphere for Bell 222A hull highlights
  const sunSpotGeo = new THREE.SphereGeometry(2.6, 16, 12);
  const sunSpotMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(4.5, 2.3, 0.95),
  });
  const sunSpot = new THREE.Mesh(sunSpotGeo, sunSpotMat);
  sunSpot.position.copy(SUN_DIRECTION).multiplyScalar(18);
  envScene.add(sunSpot);

  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;

  skyGeo.dispose();
  skyMat.dispose();
  skyTex.dispose();
  sunSpotGeo.dispose();
  sunSpotMat.dispose();
  pmrem.dispose();
}

applySunsetEnvironment();

// 1980s desert sunset lighting
const hemiLight = new THREE.HemisphereLight(0xffb884, 0x3a1c2d, 0.95);
hemiLight.matrixAutoUpdate = false;
hemiLight.updateMatrix();
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffd292, 2.65);
sunLight.position.copy(SUN_DIRECTION).multiplyScalar(420);
sunLight.matrixAutoUpdate = false;
sunLight.updateMatrix();
scene.add(sunLight);

const rimLight = new THREE.DirectionalLight(0x76b0ff, 0.88);
rimLight.position.set(-SUN_DIRECTION.x * 260, 110, -SUN_DIRECTION.z * 260);
rimLight.matrixAutoUpdate = false;
rimLight.updateMatrix();
scene.add(rimLight);

// World, player aircraft, and Level 1 mission ("Jensen's Mistake")
const desert = createDesertWorld(scene);
const windfox = createWindFox();
scene.add(windfox.group);
scene.add(windfox.debrisGroup);
const mission = createLevel1Mission(scene, desert.getGroundHeight, cockpitAudio);

// Pre-allocated DOM marker pool for smuggling trucks
const markerNodes = new Map();
const markerNodeList = [];
function getMarkerNode(id) {
  let entry = markerNodes.get(id);
  if (entry) return entry;
  const el = document.createElement('div');
  el.className = 'target-marker';
  el.innerHTML =
    '<div class="target-diamond"></div>' +
    '<div class="target-chevron"></div>' +
    '<div class="target-tag"></div>' +
    '<div class="target-hp"><div class="target-hp-fill"></div></div>';
  hudTargetsEl.appendChild(el);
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
  markerNodes.set(id, entry);
  markerNodeList.push(entry);
  return entry;
}

// Keyboard & combat input state
const keys = new Set();
let gearToggleQueued = false;
let weaponsToggleQueued = false;
let rotorSpoolToggleQueued = false;
let filmCadenceToggleQueued = false;
let missileFireQueued = false;
let mouseFireCannon = false;

const preventedKeys = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

let controlsVisible = true;
let levelStarted = false;
let shadersCompiled = false;
let needsStaticRender = true;

function showLevelBriefing(briefing) {
  levelStarted = false;
  needsStaticRender = true;
  keys.clear();
  mouseFireCannon = false;
  if (briefing) {
    if (levelCodeEl) levelCodeEl.textContent = briefing.code || '';
    if (levelTitleEl) levelTitleEl.textContent = briefing.title || '';
    if (levelSectorEl) levelSectorEl.textContent = briefing.sector || '';
    if (levelSummaryEl) levelSummaryEl.textContent = briefing.summary || '';
    if (levelGoalsEl) {
      levelGoalsEl.innerHTML = '';
      for (const goal of briefing.goals || []) {
        const li = document.createElement('li');
        li.textContent = goal;
        levelGoalsEl.appendChild(li);
      }
    }
  }
  if (levelScreenEl) {
    levelScreenEl.classList.remove('is-hidden');
  }
}

function dismissLevelBriefing() {
  if (levelStarted) return;
  levelStarted = true;
  if (levelScreenEl) {
    levelScreenEl.classList.add('is-hidden');
  }
  cockpitAudio.unlock();
  updateHUD();
}

showLevelBriefing(mission.briefing);

function setControlsVisible(visible) {
  controlsVisible = Boolean(visible);
  if (controlsPanelEl) {
    controlsPanelEl.classList.toggle('is-hidden', !controlsVisible);
  }
  if (controlsOpenBtnEl) {
    controlsOpenBtnEl.classList.toggle('is-hidden', controlsVisible);
  }
}

function relaunchFromLair() {
  keys.clear();
  mouseFireCannon = false;
  if (viewMode === 'cockpit') {
    setViewMode('external');
  }
  resetOrbitCamera();
  windfox.resetToLair();
  mission.reset();
  chasePos.set(0, 4.2, 13.5);
  chaseTarget.set(0, 2.2, 0);
  lastCrashVisible = null;
  levelStarted = true;
  updateHUD();
}

window.addEventListener('keydown', (event) => {
  if (!levelStarted) {
    event.preventDefault();
    dismissLevelBriefing();
    return;
  }
  if (preventedKeys.has(event.code)) {
    event.preventDefault();
  }
  cockpitAudio.unlock();
  if (!event.repeat) {
    if (event.code === 'KeyG') gearToggleQueued = true;
    if (event.code === 'KeyX') weaponsToggleQueued = true;
    if (event.code === 'KeyK') missileFireQueued = true;
    if (event.code === 'KeyP' && (mission.state.complete || windfox.state.crashed)) {
      if (windfox.state.crashed) {
        relaunchFromLair();
      } else {
        windfox.resetToLair();
        mission.reset();
        chasePos.set(0, 4.2, 13.5);
        chaseTarget.set(0, 2.2, 0);
        showLevelBriefing(mission.briefing);
      }
    }
    if (event.code === 'KeyR') rotorSpoolToggleQueued = true;
    if (event.code === 'KeyC') filmCadenceToggleQueued = true;
    if (event.code === 'KeyV') resetOrbitCamera();
    if (event.code === 'KeyM') cockpitAudio.toggleMute();
    if (event.code === 'Tab') toggleViewMode();
    if (event.code === 'Digit1') setViewMode('external');
    if (event.code === 'Digit2') setViewMode('cockpit');
    if (event.code === 'Backquote' || event.key === '~' || event.key === '`') {
      event.preventDefault();
      setControlsVisible(!controlsVisible);
    }
  }
  keys.add(event.code);
});

if (levelScreenEl) {
  levelScreenEl.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    dismissLevelBriefing();
  });
}

window.addEventListener('pointerdown', (event) => {
  if (!levelStarted) return;
  if (
    (controlsCloseBtnEl && controlsCloseBtnEl.contains(event.target)) ||
    (controlsOpenBtnEl && controlsOpenBtnEl.contains(event.target)) ||
    (hudReplayBtnEl && hudReplayBtnEl.contains(event.target)) ||
    (hudCrashRetryBtnEl && hudCrashRetryBtnEl.contains(event.target))
  ) {
    return;
  }
  cockpitAudio.unlock();
});

canvas.addEventListener('contextmenu', (event) => {
  event.preventDefault();
});

if (hudReplayBtnEl) {
  hudReplayBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    windfox.resetToLair();
    mission.reset();
    chasePos.set(0, 4.2, 13.5);
    chaseTarget.set(0, 2.2, 0);
    showLevelBriefing(mission.briefing);
  });
}

if (hudCrashRetryBtnEl) {
  hudCrashRetryBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    relaunchFromLair();
  });
}

if (controlsCloseBtnEl) {
  controlsCloseBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    setControlsVisible(false);
  });
}

if (controlsOpenBtnEl) {
  controlsOpenBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    setControlsVisible(true);
  });
}

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('pointerup', (event) => {
  if (event.button === 0) {
    mouseFireCannon = false;
  }
});

window.addEventListener('blur', () => {
  keys.clear();
  mouseFireCannon = false;
});

const inputState = {
  thrust: 0,
  yaw: 0,
  strafe: 0,
  vertical: 0,
  turboHeld: false,
  fireCannon: false,
  fireMissile: false,
  toggleGear: false,
  toggleWeapons: false,
  toggleRotorSpool: false,
  toggleFilmCadence: false,
};

function readInput() {
  inputState.thrust =
    (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
    (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  inputState.yaw =
    (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) -
    (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  inputState.strafe = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  inputState.vertical =
    (keys.has('Space') ? 1 : 0) -
    (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0);
  inputState.turboHeld = keys.has('KeyF');
  inputState.fireCannon = mouseFireCannon || keys.has('KeyJ');
  inputState.fireMissile = missileFireQueued;
  missileFireQueued = false;

  inputState.toggleGear = gearToggleQueued;
  inputState.toggleWeapons = weaponsToggleQueued;
  inputState.toggleRotorSpool = rotorSpoolToggleQueued;
  inputState.toggleFilmCadence = filmCadenceToggleQueued;
  gearToggleQueued = false;
  weaponsToggleQueued = false;
  rotorSpoolToggleQueued = false;
  filmCadenceToggleQueued = false;

  return inputState;
}

// Smooth damped chase & orbital camera state
const DEFAULT_ORBIT_YAW = 0;
const DEFAULT_ORBIT_PITCH = 0.34;
const DEFAULT_ORBIT_DIST = 18;

let orbitYaw = DEFAULT_ORBIT_YAW;
let orbitPitch = DEFAULT_ORBIT_PITCH;
let orbitDistance = DEFAULT_ORBIT_DIST;
let targetOrbitYaw = DEFAULT_ORBIT_YAW;
let targetOrbitPitch = DEFAULT_ORBIT_PITCH;
let targetOrbitDistance = DEFAULT_ORBIT_DIST;

let viewMode = 'external';
let cockpitLookYaw = 0;
let cockpitLookPitch = 0;
let targetCockpitLookYaw = 0;
let targetCockpitLookPitch = 0;

function setViewMode(nextMode) {
  const normalized = nextMode === 'cockpit' ? 'cockpit' : 'external';
  if (viewMode === normalized) return;
  viewMode = normalized;
  camera.near = viewMode === 'cockpit' ? 0.06 : 0.5;
  camera.updateProjectionMatrix();
  windfox.setViewMode(viewMode);
  cockpitAudio.setInteriorActive(viewMode === 'cockpit');

  if (viewMode === 'cockpit') {
    cockpitLookYaw = 0;
    cockpitLookPitch = 0;
    targetCockpitLookYaw = 0;
    targetCockpitLookPitch = 0;
    cockpitAudio.unlock();
  } else {
    // Snap external chase camera neatly behind WindFox on exit from cockpit
    const { position, yaw } = windfox.state;
    const totalYaw = yaw + orbitYaw;
    const horizDist = Math.cos(orbitPitch) * orbitDistance;
    chasePos.set(
      position.x + Math.sin(totalYaw) * horizDist,
      position.y + Math.sin(orbitPitch) * orbitDistance,
      position.z + Math.cos(totalYaw) * horizDist
    );
    chaseTarget.copy(position);
  }
}

function toggleViewMode() {
  setViewMode(viewMode === 'cockpit' ? 'external' : 'cockpit');
}

function resetOrbitCamera() {
  if (viewMode === 'cockpit') {
    targetCockpitLookYaw = 0;
    targetCockpitLookPitch = 0;
    return;
  }
  targetOrbitYaw = DEFAULT_ORBIT_YAW;
  targetOrbitPitch = DEFAULT_ORBIT_PITCH;
  targetOrbitDistance = DEFAULT_ORBIT_DIST;
}

// Trap trackpad/mousepad scroll events; Option (Alt) + scroll orbits or pans cockpit head look
window.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    if (viewMode === 'cockpit') {
      if (event.altKey) {
        targetCockpitLookYaw = THREE.MathUtils.clamp(
          targetCockpitLookYaw - event.deltaX * 0.0045,
          -1.25,
          1.25
        );
        targetCockpitLookPitch = THREE.MathUtils.clamp(
          targetCockpitLookPitch - event.deltaY * 0.0035,
          -0.42,
          0.72
        );
      }
      return;
    }

    if (event.altKey) {
      targetOrbitYaw -= event.deltaX * 0.0055;
      targetOrbitPitch = THREE.MathUtils.clamp(
        targetOrbitPitch + event.deltaY * 0.0045,
        -0.32,
        1.25
      );
    } else {
      targetOrbitDistance = THREE.MathUtils.clamp(
        targetOrbitDistance + event.deltaY * 0.015,
        8,
        42
      );
    }
  },
  { passive: false }
);

// Companion Option + pointer drag orbit and double-click camera reset
let isOrbitDragging = false;
let lastPointerX = 0;
let lastPointerY = 0;

canvas.addEventListener('pointerdown', (event) => {
  if (!levelStarted) return;
  if (event.altKey) {
    isOrbitDragging = true;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (event.button === 0) {
    mouseFireCannon = true;
  } else if (event.button === 2) {
    missileFireQueued = true;
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (!isOrbitDragging) return;
  const dx = event.clientX - lastPointerX;
  const dy = event.clientY - lastPointerY;
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  if (viewMode === 'cockpit') {
    targetCockpitLookYaw = THREE.MathUtils.clamp(targetCockpitLookYaw - dx * 0.006, -1.25, 1.25);
    targetCockpitLookPitch = THREE.MathUtils.clamp(targetCockpitLookPitch - dy * 0.005, -0.42, 0.72);
    return;
  }
  targetOrbitYaw -= dx * 0.008;
  targetOrbitPitch = THREE.MathUtils.clamp(targetOrbitPitch + dy * 0.006, -0.32, 1.25);
});

canvas.addEventListener('pointerup', (event) => {
  if (isOrbitDragging) {
    isOrbitDragging = false;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  }
});

canvas.addEventListener('pointercancel', () => {
  isOrbitDragging = false;
});

canvas.addEventListener('dblclick', () => {
  resetOrbitCamera();
});

const chasePos = new THREE.Vector3(0, 4.2, 13.5);
const chaseTarget = new THREE.Vector3(0, 2.2, 0);
const desiredPos = new THREE.Vector3();
const desiredTarget = new THREE.Vector3();
const camOffset = new THREE.Vector3();
const lookOffset = new THREE.Vector3();
const cockpitCamPos = new THREE.Vector3();
const cockpitCamQuat = new THREE.Quaternion();
const leftMuzzlePos = new THREE.Vector3();
const rightMuzzlePos = new THREE.Vector3();
const ventralMuzzlePos = new THREE.Vector3();
const heliForwardVec = new THREE.Vector3();
const camAimDir = new THREE.Vector3();
const aimTargetPoint = new THREE.Vector3();
const raySamplePos = new THREE.Vector3();

function computeCrosshairAimPoint(lockedTruck) {
  if (lockedTruck && !lockedTruck.destroyed) {
    aimTargetPoint.set(
      lockedTruck.position.x,
      lockedTruck.position.y + 2.0,
      lockedTruck.position.z
    );
    return aimTargetPoint;
  }
  camera.getWorldDirection(camAimDir);
  for (let d = 35; d <= 320; d += 18) {
    raySamplePos.copy(camera.position).addScaledVector(camAimDir, d);
    if (raySamplePos.y <= desert.getGroundHeight(raySamplePos.x, raySamplePos.z) + 1.0) {
      aimTargetPoint.copy(raySamplePos);
      return aimTargetPoint;
    }
  }
  aimTargetPoint.copy(camera.position).addScaledVector(camAimDir, 240);
  return aimTargetPoint;
}

let lastTime = performance.now();
const EMPTY_CONTACTS = [];
const activeMarkerIds = new Set();
let lastLitBars = -1;
let lastEmerged = null;
let lastToastVisible = null;
let lastToastText = '';
let lastCompleteVisible = null;
let lastCompleteStats = '';
let lastCrashVisible = null;
let lastCrashReason = '';
let lastCrashStats = '';
let lastHullWidth = '';
let lastHullText = '';
let lastHullLow = null;
let lastTurboCls = false;
let lastWeapCls = false;
let lastCockpitCls = false;
let lastCrashCls = false;
let lastDmgFlashCls = false;
let lastBoostLockedCls = false;
let lastBoostLowCls = false;
let lastBoostEmptyCls = false;
let lastBoostRefuelCls = false;
let lastMissionLockedCls = false;
let lastMissionCompleteCls = false;
let lastReticleHitCls = false;
let lastReticleLockingCls = false;
let lastReticleLockedCls = false;
let lastReticleOverheatCls = false;
let crashCamYaw = 0;

function updateHUD() {
  const {
    position,
    yaw,
    turbo,
    turboBlockedByGear,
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
    crashReason,
    crashSpeedMps,
  } = windfox.state;

  const altFeet = Math.min(9999, Math.max(0, Math.round(position.y * 12)));
  const mph = Math.min(999, Math.round(speed * 2.236936));

  // Convert Three.js yaw (0 = -Z North) to compass degrees (0..359)
  const headingDeg = (Math.round((((-yaw * 180) / Math.PI) % 360 + 360) % 360)) % 360;

  altDisplay.setText(String(altFeet).padStart(4, '0'));
  spdDisplay.setText(String(mph).padStart(3, '0'));
  spdUnitDisplay.setText('MPH ');
  hdgDisplay.setText(`${String(headingDeg).padStart(3, '0')}°`);
  modeDisplay.setText(crashed ? 'CRASH ' : turbo ? 'TURBO ' : 'CRUISE');
  gearDisplay.setText(gearDown ? 'DOWN' : 'UP  ');
  weapDisplay.setText(weaponsOut ? 'ARMED ' : 'STOWED');
  rpmDisplay.setText(String(Math.round(rotorRpm)).padStart(3, '0'));
  cadenceDisplay.setText(discrete24fps ? '24FPS' : '60+  ');

  const fuelPct = Math.round(turboFuel * 100);
  const litBars = turboFuel <= 0 ? 0 : Math.max(1, Math.ceil(turboFuel * BOOST_BAR_COUNT));
  if (litBars !== lastLitBars) {
    lastLitBars = litBars;
    for (let i = 0; i < BOOST_BAR_COUNT; i++) {
      boostBars[i].classList.toggle('on', i < litBars);
    }
  }
  boostPctDisplay.setText(String(fuelPct).padStart(3, '0'));
  const gearLocked = gearDown || gearProgress > 0.1;
  boostStatusDisplay.setText(
    turbo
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
  if (turbo !== lastTurboCls) {
    lastTurboCls = turbo;
    hudEl.classList.toggle('turbo-active', turbo);
  }
  if (weaponsOut !== lastWeapCls) {
    lastWeapCls = weaponsOut;
    hudEl.classList.toggle('weapons-armed', weaponsOut);
  }
  if (isCockpit !== lastCockpitCls) {
    lastCockpitCls = isCockpit;
    hudEl.classList.toggle('cockpit-view', isCockpit);
  }
  if (isCrashedBool !== lastCrashCls) {
    lastCrashCls = isCrashedBool;
    hudEl.classList.toggle('is-crashed', isCrashedBool);
  }
  if (isDmgFlash !== lastDmgFlashCls) {
    lastDmgFlashCls = isDmgFlash;
    hudEl.classList.toggle('damage-flash', isDmgFlash);
  }

  const hullPctVal = Math.max(0, Math.round((hull / (maxHull || 100)) * 100));
  const hullWidthStr = `${hullPctVal}%`;
  if (hudHullFillEl && hullWidthStr !== lastHullWidth) {
    lastHullWidth = hullWidthStr;
    hudHullFillEl.style.width = hullWidthStr;
  }
  if (hudHullPctEl && hullWidthStr !== lastHullText) {
    lastHullText = hullWidthStr;
    hudHullPctEl.textContent = hullWidthStr;
  }
  const hullLow = hullPctVal <= 35;
  if (hudHullRowEl && hullLow !== lastHullLow) {
    lastHullLow = hullLow;
    hudHullRowEl.classList.toggle('hull-low', hullLow);
  }
  const boostLocked = Boolean(turboBlockedByGear);
  const boostLow = turboFuel <= 0.25 && turboFuel > 0 && !refueling;
  const boostEmpty = turboFuel <= 0;
  if (boostLocked !== lastBoostLockedCls) {
    lastBoostLockedCls = boostLocked;
    hudBoostEl.classList.toggle('boost-locked', boostLocked);
  }
  if (boostLow !== lastBoostLowCls) {
    lastBoostLowCls = boostLow;
    hudBoostEl.classList.toggle('boost-low', boostLow);
  }
  if (boostEmpty !== lastBoostEmptyCls) {
    lastBoostEmptyCls = boostEmpty;
    hudBoostEl.classList.toggle('boost-empty', boostEmpty);
  }
  if (refueling !== lastBoostRefuelCls) {
    lastBoostRefuelCls = refueling;
    hudBoostEl.classList.toggle('boost-refuel', refueling);
  }

  // Mission HUD, Tactical Radar visibility & 2D target brackets (hidden inside Lair)
  const emerged = Boolean(windfox.state.hasExitedLair);
  if (emerged !== lastEmerged) {
    lastEmerged = emerged;
    if (hudRadarPanelEl) {
      hudRadarPanelEl.classList.toggle('is-hidden', !emerged);
    }
    if (hudTargetsEl) {
      hudTargetsEl.classList.toggle('is-hidden', !emerged);
    }
  }

  const hudMission = mission.getHudState(camera, viewportWidth, viewportHeight);
  trucksRemDisplay.setText(String(hudMission.remainingTrucks).padStart(2, '0'));
  missionStatusDisplay.setText(
    crashed
      ? 'MAYDAY '
      : !emerged
        ? 'IN LAIR'
        : hudMission.complete
          ? 'CLEARED'
          : hudMission.locked
            ? 'LOCKED '
            : 'HUNTING'
  );
  const missionLocked = emerged && hudMission.locked && !hudMission.complete && !crashed;
  if (missionLocked !== lastMissionLockedCls) {
    lastMissionLockedCls = missionLocked;
    hudMissionEl.classList.toggle('is-locked', missionLocked);
  }
  if (hudMission.complete !== lastMissionCompleteCls) {
    lastMissionCompleteCls = hudMission.complete;
    hudMissionEl.classList.toggle('is-complete', hudMission.complete);
  }
  if (hudReticleEl) {
    const retHit = hudMission.hitMarkerTimer > 0;
    const retLocking = !crashed && hudMission.lockProgress > 0.05 && !hudMission.locked;
    const retLocked = !crashed && hudMission.locked;
    const retOverheat = hudMission.gunOverheated;
    if (retHit !== lastReticleHitCls) {
      lastReticleHitCls = retHit;
      hudReticleEl.classList.toggle('hit-flash', retHit);
    }
    if (retLocking !== lastReticleLockingCls) {
      lastReticleLockingCls = retLocking;
      hudReticleEl.classList.toggle('is-locking', retLocking);
    }
    if (retLocked !== lastReticleLockedCls) {
      lastReticleLockedCls = retLocked;
      hudReticleEl.classList.toggle('is-locked', retLocked);
    }
    if (retOverheat !== lastReticleOverheatCls) {
      lastReticleOverheatCls = retOverheat;
      hudReticleEl.classList.toggle('is-overheat', retOverheat);
    }
  }

  if (hudToastEl) {
    const showToast = !crashed && hudMission.killMessageTimer > 0 && !hudMission.complete;
    if (showToast !== lastToastVisible) {
      lastToastVisible = showToast;
      hudToastEl.classList.toggle('is-hidden', !showToast);
    }
    if (showToast && hudMission.killMessage !== lastToastText) {
      lastToastText = hudMission.killMessage;
      hudToastEl.textContent = hudMission.killMessage;
    }
  }

  if (hudCompleteEl) {
    const isComplete = !crashed && Boolean(hudMission.complete);
    if (isComplete !== lastCompleteVisible) {
      lastCompleteVisible = isComplete;
      hudCompleteEl.classList.toggle('is-hidden', !isComplete);
    }
    if (isComplete && hudCompleteStatsEl) {
      const totalSec = Math.floor(hudMission.elapsedTime);
      const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const secs = String(totalSec % 60).padStart(2, '0');
      const statsText = `ILLEGAL GPUS VAPORIZED: ${hudMission.chipsVaporized.toLocaleString()} · TIME: ${mins}:${secs}`;
      if (statsText !== lastCompleteStats) {
        lastCompleteStats = statsText;
        hudCompleteStatsEl.textContent = statsText;
      }
    }
  }

  if (hudCrashEl) {
    const isCrashed = Boolean(crashed);
    if (isCrashed !== lastCrashVisible) {
      lastCrashVisible = isCrashed;
      hudCrashEl.classList.toggle('is-hidden', !isCrashed);
    }
    if (isCrashed) {
      if (hudCrashReasonEl && crashReason !== lastCrashReason) {
        lastCrashReason = crashReason;
        hudCrashReasonEl.textContent = crashReason || 'AIRFRAME IMPACT';
      }
      if (hudCrashStatsEl) {
        const impactMph = String(Math.min(999, Math.round(crashSpeedMps * 2.236936))).padStart(3, '0');
        const remStr = String(hudMission.remainingTrucks).padStart(2, '0');
        const crashStats = `IMPACT SPEED: ${impactMph} MPH · TRUCKS REMAINING: ${remStr}`;
        if (crashStats !== lastCrashStats) {
          lastCrashStats = crashStats;
          hudCrashStatsEl.textContent = crashStats;
        }
      }
    }
  }

  activeMarkerIds.clear();
  for (let i = 0; i < hudMission.markers.length; i++) {
    const m = hudMission.markers[i];
    activeMarkerIds.add(m.id);
    const node = getMarkerNode(m.id);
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
  for (let i = 0; i < markerNodeList.length; i++) {
    const node = markerNodeList[i];
    if (!activeMarkerIds.has(node.id) && node.lastDisplay !== 'none') {
      node.lastDisplay = 'none';
      node.el.style.display = 'none';
    }
  }
}

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (!levelStarted) {
    const assetsReady = Boolean(windfox.state.modelLoaded && desert.lair.loaded);
    if (levelPromptEl) {
      const promptText = assetsReady
        ? 'SYSTEMS ONLINE — PRESS ANY KEY TO START'
        : 'LOADING AIRFRAME & LAIR — PRESS ANY KEY TO START';
      if (levelPromptEl.textContent !== promptText) {
        levelPromptEl.textContent = promptText;
        levelPromptEl.classList.toggle('is-ready', assetsReady);
      }
    }
    if (assetsReady && !shadersCompiled) {
      shadersCompiled = true;
      renderer.compile(scene, camera);
      needsStaticRender = true;
    }
    if (needsStaticRender) {
      needsStaticRender = false;
      desert.update(windfox.state.position, 0);
      camera.lookAt(chaseTarget);
      updateHUD();
      renderer.render(scene, camera);
    }
    return;
  }

  const input = readInput();
  windfox.update(dt, input, desert.getGroundHeight, desert.lair);
  cockpitAudio.update(dt, windfox.state, input);

  if (windfox.state.crashJustHappened) {
    crashCamYaw = windfox.state.yaw;
    setViewMode('external');
    mission.spawnCrashExplosion(windfox.state.position);
    cockpitAudio.playExplosion(0);
  }
  if (windfox.state.secondaryBlast) {
    mission.spawnCollisionSparks(windfox.state.position, 1.0);
    cockpitAudio.playExplosion(120);
  }
  if (windfox.state.scrapeIntensity > 0) {
    mission.spawnCollisionSparks(windfox.state.scrapePoint, windfox.state.scrapeIntensity);
    cockpitAudio.playImpactScrape(windfox.state.scrapeIntensity);
  }
  if (windfox.state.crashed) {
    windfox.state.crashSmokeTimer -= dt;
    if (windfox.state.crashSmokeTimer <= 0) {
      windfox.state.crashSmokeTimer = 0.18;
      mission.spawnWreckSmoke(windfox.state.position);
    }
    const bursts = windfox.state.smokeBurstPositions;
    for (let i = 0; i < bursts.length; i++) {
      mission.spawnWreckSmoke(bursts[i]);
    }
  }

  // Fire weapons toward center crosshair / locked smuggling truck (gated on cannon cooldown)
  const canCannon = input.fireCannon && mission.canFireCannon();
  if (!windfox.state.crashed && (canCannon || input.fireMissile)) {
    windfox.getWeaponMuzzles(leftMuzzlePos, rightMuzzlePos, ventralMuzzlePos, heliForwardVec);
    const locked = mission.getLockedTruck();
    const aimPt = computeCrosshairAimPoint(locked);
    if (canCannon) {
      mission.fireCannon(leftMuzzlePos, rightMuzzlePos, aimPt);
    }
    if (input.fireMissile) {
      mission.fireMissile(ventralMuzzlePos, aimPt, locked, heliForwardVec);
    }
  }

  mission.update(dt, windfox.state, camera, windfox.applyDamage, windfox.getWeaponMuzzles);
  desert.update(windfox.state.position, dt);
  const emerged = Boolean(windfox.state.hasExitedLair);
  tacticalRadar.update(
    dt,
    windfox.state,
    emerged ? mission.getRadarContacts() : EMPTY_CONTACTS,
    undefined,
    emerged
  );

  // Update camera (First-Person Cockpit vs External Chase/Orbit)
  const { position, yaw, turbo, speed } = windfox.state;
  const orbitLerp = 1 - Math.exp(-10 * dt);

  if (viewMode === 'cockpit') {
    cockpitLookYaw = THREE.MathUtils.lerp(cockpitLookYaw, targetCockpitLookYaw, orbitLerp);
    cockpitLookPitch = THREE.MathUtils.lerp(cockpitLookPitch, targetCockpitLookPitch, orbitLerp);
    windfox.getCockpitCameraTransform(
      cockpitCamPos,
      cockpitCamQuat,
      cockpitLookYaw,
      cockpitLookPitch
    );

    if ((turbo && speed > 45) || mission.state.cameraShake > 0.005) {
      const turboShake = turbo && speed > 45 ? Math.min(0.012, (speed - 45) * 0.00014) : 0;
      const shake = turboShake + mission.state.cameraShake * 0.25;
      camera.position.set(
        cockpitCamPos.x + (Math.random() - 0.5) * shake,
        cockpitCamPos.y + (Math.random() - 0.5) * shake,
        cockpitCamPos.z + (Math.random() - 0.5) * shake
      );
    } else {
      camera.position.copy(cockpitCamPos);
    }
    camera.quaternion.copy(cockpitCamQuat);
  } else {
    orbitYaw = THREE.MathUtils.lerp(orbitYaw, targetOrbitYaw, orbitLerp);
    orbitPitch = THREE.MathUtils.lerp(orbitPitch, targetOrbitPitch, orbitLerp);
    orbitDistance = THREE.MathUtils.lerp(orbitDistance, targetOrbitDistance, orbitLerp);

    const inChimney = windfox.state.inLair && position.y < desert.lair.rimY + 2;
    const rawDist = windfox.state.crashed
      ? Math.min(28, orbitDistance + 6)
      : turbo
        ? orbitDistance + 4
        : orbitDistance;
    const dist = inChimney ? Math.min(rawDist, windfox.state.crashed ? 14.0 : 12.0) : rawDist;
    const camBaseYaw = windfox.state.crashed ? crashCamYaw : yaw;
    const totalYaw = camBaseYaw + orbitYaw;
    const horizDist = Math.cos(orbitPitch) * dist;
    const heightAbove = Math.sin(orbitPitch) * dist;

    camOffset.set(
      Math.sin(totalYaw) * horizDist,
      heightAbove,
      Math.cos(totalYaw) * horizDist
    );
    desiredPos.copy(position).add(camOffset);

    // Keep camera above terrain surface
    const camGround = desert.getGroundHeight(desiredPos.x, desiredPos.z) + 1.5;
    if (desiredPos.y < camGround) {
      desiredPos.y = camGround;
    }

    // Clamp chase camera inside Lair chimney walls during vertical climb-out
    if (inChimney) {
      const camR = Math.hypot(desiredPos.x, desiredPos.z);
      const maxCamR = Math.max(3.5, desert.lair.getInnerRadius(desiredPos.y) - 1.5);
      if (camR > maxCamR && camR > 1e-4) {
        const s = maxCamR / camR;
        desiredPos.x *= s;
        desiredPos.z *= s;
      }
    }

    // Blend look target from forward chase lead to wreckage center when crashed/orbiting
    if (windfox.state.crashed) {
      desiredTarget.copy(position);
    } else {
      const orbitDeviation = Math.hypot(orbitYaw, orbitPitch - DEFAULT_ORBIT_PITCH);
      const orbitBlend = Math.min(1, orbitDeviation * 2.5);
      const leadScale = inChimney ? 0.35 : 1.0;
      const lookLead = 14 * (1 - orbitBlend) * leadScale;
      const lookHeight = THREE.MathUtils.lerp(1.8, 0.8, orbitBlend);

      lookOffset.set(-Math.sin(yaw) * lookLead, lookHeight, -Math.cos(yaw) * lookLead);
      desiredTarget.copy(position).add(lookOffset);
    }

    const posSmoothing = 1 - Math.exp(-4.8 * dt);
    const lookSmoothing = 1 - Math.exp(-6.5 * dt);
    chasePos.lerp(desiredPos, posSmoothing);
    chaseTarget.lerp(desiredTarget, lookSmoothing);

    // Subtle high-speed airframe vibration + explosion shockwave shake
    const turboShake = turbo && speed > 45 ? Math.min(0.18, (speed - 45) * 0.002) : 0;
    const totalShake = turboShake + mission.state.cameraShake;
    if (totalShake > 0.005) {
      camera.position.set(
        chasePos.x + (Math.random() - 0.5) * totalShake,
        chasePos.y + (Math.random() - 0.5) * totalShake,
        chasePos.z + (Math.random() - 0.5) * totalShake
      );
    } else {
      camera.position.copy(chasePos);
    }

    camera.lookAt(chaseTarget);
  }

  // Dynamic FOV kick in Turbo Mach mode
  const baseFov = viewMode === 'cockpit' ? 66 : 60;
  const targetFov = turbo ? 76 : baseFov;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }

  updateHUD();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  camera.aspect = viewportWidth / viewportHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(viewportWidth, viewportHeight);
  needsStaticRender = true;
});

requestAnimationFrame(animate);
