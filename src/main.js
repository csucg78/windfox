import * as THREE from 'three';
import { SegmentDisplay } from './SegmentDisplay.js';
import { WindFoxAudio } from './WindFoxAudio.js';
import { TacticalRadar } from './TacticalRadar.js';
import { AttitudeHud } from './AttitudeHud.js';
import { MenuGrid } from './MenuGrid.js';
import { MenuMusic } from './MenuMusic.js';
import { MenuShowcase } from './MenuShowcase.js';

const canvas = document.getElementById('game-canvas');
const missionDissolveCanvasEl = document.getElementById('mission-dissolve-canvas');
const missionDissolveCtx = missionDissolveCanvasEl ? missionDissolveCanvasEl.getContext('2d') : null;
const hudEl = document.getElementById('hud');
const missionIntroOverlayEl = document.getElementById('mission-intro-overlay');
const missionIntroCodeEl = document.getElementById('mission-intro-code');
const missionIntroTitleEl = document.getElementById('mission-intro-title');
const hudBoostEl = document.getElementById('hud-boost');
const boostBarsContainer = document.getElementById('hud-boost-bars');
const hudMissionEl = document.getElementById('hud-mission');
const hudMissionTitleEl = document.getElementById('hud-mission-title');
const hudTrucksTotalEl = document.getElementById('hud-trucks-total');
const hudHullRowEl = document.getElementById('hud-hull-row');
const hudHullFillEl = document.getElementById('hud-hull-fill');
const hudHullPctEl = document.getElementById('hud-hull-pct');
const hudRadarPanelEl = document.getElementById('hud-radar-panel');
const hudTargetsEl = document.getElementById('hud-targets');
const hudToastEl = document.getElementById('hud-toast');
const hudReticleEl = document.getElementById('hud-reticle');
const reticleStickEl = document.getElementById('reticle-stick');
const hudGunPipperEl = document.getElementById('hud-gun-pipper');
const hudGunRangeEl = document.getElementById('hud-gun-range');
const hudCompleteEl = document.getElementById('hud-complete');
const hudCompleteStatsEl = document.getElementById('hud-complete-stats');
const hudReplayBtnEl = document.getElementById('hud-replay-btn');
const hudCrashEl = document.getElementById('hud-crash');
const hudCrashReasonEl = document.getElementById('hud-crash-reason');
const hudCrashStatsEl = document.getElementById('hud-crash-stats');
const hudCrashRetryBtnEl = document.getElementById('hud-crash-retry-btn');
const hudPauseEl = document.getElementById('hud-pause');
const hudPauseResumeBtnEl = document.getElementById('hud-pause-resume-btn');
const hudPauseFullscreenBtnEl = document.getElementById('hud-pause-fullscreen-btn');
const hudPauseMenuBtnEl = document.getElementById('hud-pause-menu-btn');
const controlsPanelEl = document.getElementById('hud-controls');
const controlsCloseBtnEl = document.getElementById('hud-controls-close');
const controlsOpenBtnEl = document.getElementById('hud-controls-open');
const levelScreenEl = document.getElementById('level-screen');
const missionListEl = document.getElementById('mission-list');
const levelCodeEl = document.getElementById('level-code');
const levelTitleEl = document.getElementById('level-title');
const levelSectorEl = document.getElementById('level-sector');
const levelSummaryEl = document.getElementById('level-summary');
const levelGoalsEl = document.getElementById('level-goals');
const levelPromptEl = document.getElementById('level-prompt');
const levelLoadBarEl = document.getElementById('level-load-bar-fill');
const levelLaunchBtnEl = document.getElementById('level-launch-btn');
const optViewBtnEl = document.getElementById('opt-view-btn');
const optAudioBtnEl = document.getElementById('opt-audio-btn');
const optFullscreenBtnEl = document.getElementById('opt-fullscreen-btn');
const menuLogoBtnEl = document.getElementById('menu-logo-btn');
const menuLogoImgEl = document.getElementById('menu-airwolf-logo');
const menuReplayIntroBtnEl = document.getElementById('menu-replay-intro-btn');
const authGateEl = document.getElementById('auth-gate');
const authFormEl = document.getElementById('auth-form');
const authInputEl = document.getElementById('auth-input');
const authErrorEl = document.getElementById('auth-error');
const loadingScreenEl = document.getElementById('loading-screen');
const loadingStatusEl = document.getElementById('loading-status');
const loadingPctEl = document.getElementById('loading-pct');
const loadingBarTrackEl = document.getElementById('loading-bar-track');
const loadingBarFillEl = document.getElementById('loading-bar-fill');
const loadingStartPromptEl = document.getElementById('loading-start-prompt');

const ACCESS_COOKIE_NAME = 'airwolf_access';
const ACCESS_HASH_HEX = '82a1930bd1eea4d1d608e59e027c2d5c69ed633b87b94c2ede3325d6b7f3e431';

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function hasAccessCookie() {
  return document.cookie.split(';').some((c) => c.trim() === `${ACCESS_COOKIE_NAME}=1`);
}

function setAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=1; max-age=31536000; path=/; SameSite=Lax`;
}

function clearAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=; max-age=0; path=/; SameSite=Lax`;
}

if (new URLSearchParams(window.location.search).has('lock')) {
  clearAccessCookie();
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
}

let isAuthenticated = hasAccessCookie();

function applyMenuIntroPhase(phase) {
  if (!levelScreenEl) return;
  levelScreenEl.classList.toggle('intro-playing', phase === 'zoom' || phase === 'hold');
  levelScreenEl.classList.toggle('intro-docking', phase === 'dock');
  levelScreenEl.classList.toggle('intro-settled', phase === 'settled');
}

const menuGrid = new MenuGrid(document.getElementById('menu-grid-canvas'), {
  logoSrc: './images/airwolf_logo.png',
  dockTargetEl: menuLogoImgEl,
  onPhaseChange: applyMenuIntroPhase,
});
const menuShowcase = new MenuShowcase(document.getElementById('menu-showcase-canvas'), {
  modelUrl: './models/windfox.glb',
  calloutsSvg: document.getElementById('menu-showcase-callouts-svg'),
  calloutsCards: document.getElementById('menu-showcase-callouts-cards'),
  onTypeChar: (ch) => cockpitAudio.playTypingChar(ch, 0.065),
  onRequestClose: () => {
    if (loadingActive) {
      if (loadingReady) {
        dismissLoadingScreen();
      }
      return;
    }
    setMenuShowcaseActive(false);
  },
});

function setMenuShowcaseActive(active) {
  if (loadingActive) return;
  const next = Boolean(active) && !levelStarted && isAuthenticated && !menuGrid.isAnimatingIntro();
  if (levelScreenEl) {
    levelScreenEl.classList.toggle('showcase-active', next);
  }
  menuShowcase.setLoadingMode(false);
  menuShowcase.setActive(next);
}
const cockpitAudio = new WindFoxAudio();
const menuMusic = new MenuMusic({
  src: './audio/airwolf_theme.m4a',
  volume: 0.52,
  onStateChange: () => syncOptionButtons(),
});
const tacticalRadar = new TacticalRadar(
  document.getElementById('hud-compass-canvas'),
  document.getElementById('hud-radar-canvas')
);
const attitudeHud = new AttitudeHud(document.getElementById('hud-attitude-canvas'));

const BOOST_BAR_COUNT = 16;
const boostBars = [];
for (let i = 0; i < BOOST_BAR_COUNT; i++) {
  const bar = document.createElement('span');
  bar.className = 'boost-bar on';
  boostBarsContainer.appendChild(bar);
  boostBars.push(bar);
}

// Segmented 1980s VFD/LED displays
const altPointerEl = document.getElementById('hud-alt-pointer');
const ALT_CEILING_FEET = 89000;
const ALT_PTR_BOTTOM_Y = 90;
const ALT_PTR_TOP_Y = 9;
let lastAltPtrY = -1;

const altDisplay = new SegmentDisplay(document.getElementById('hud-alt'), {
  mode: '7seg',
  length: 5,
  initialText: '00000',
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
  initialText: '06',
});
const missionStatusDisplay = new SegmentDisplay(document.getElementById('hud-mission-status'), {
  mode: '14seg',
  length: 7,
  initialText: 'IN LAIR',
});
const fltDisplay = new SegmentDisplay(document.getElementById('hud-flt'), {
  mode: '14seg',
  length: 4,
  initialText: 'SAS ',
});
const gloadDisplay = new SegmentDisplay(document.getElementById('hud-gload'), {
  mode: '7seg',
  length: 3,
  initialText: ' 1.0',
});

// Renderer setup
let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
attitudeHud.resize(viewportWidth, viewportHeight);
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewportWidth, viewportHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// Scene & camera (0.5m near plane outside for crisp depth precision; 0.06m in cockpit)
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.5,
  2400
);

// Procedural PMREM environment maps:
// 1. Desert sunset (warm horizon + sunset hotspot)
// 2. Airwolf Lair (pitch-black cavern + intense overhead cool-white skylight + steel-blue mist)
function createEnvironments(sunDirection) {
  const pmrem = new THREE.PMREMGenerator(renderer);

  // --- Sunset environment ---
  const sunsetScene = new THREE.Scene();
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
  sunsetScene.add(new THREE.Mesh(skyGeo, skyMat));

  const sunSpotGeo = new THREE.SphereGeometry(2.6, 16, 12);
  const sunSpotMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(4.5, 2.3, 0.95),
  });
  const sunSpot = new THREE.Mesh(sunSpotGeo, sunSpotMat);
  sunSpot.position.copy(sunDirection).multiplyScalar(18);
  sunsetScene.add(sunSpot);

  const sunsetRT = pmrem.fromScene(sunsetScene, 0.04);

  // --- Airwolf Lair environment ---
  const lairScene = new THREE.Scene();
  const lairCanvas = document.createElement('canvas');
  lairCanvas.width = 16;
  lairCanvas.height = 128;
  const lCtx = lairCanvas.getContext('2d');
  const lGrad = lCtx.createLinearGradient(0, 0, 0, lairCanvas.height);
  lGrad.addColorStop(0.0, '#183760');
  lGrad.addColorStop(0.28, '#0b1c36');
  lGrad.addColorStop(0.52, '#03060c');
  lGrad.addColorStop(0.82, '#040303');
  lGrad.addColorStop(1.0, '#120d08');
  lCtx.fillStyle = lGrad;
  lCtx.fillRect(0, 0, lairCanvas.width, lairCanvas.height);

  const lairTex = new THREE.CanvasTexture(lairCanvas);
  lairTex.colorSpace = THREE.SRGBColorSpace;
  const lairMat = new THREE.MeshBasicMaterial({ map: lairTex, side: THREE.BackSide });
  lairScene.add(new THREE.Mesh(skyGeo, lairMat));

  // Crisp zenith skylight hotspot for bright white specular glints on Bell 222A nose, canopy & blades
  const lairSpotGeo = new THREE.SphereGeometry(3.2, 16, 12);
  const lairSpotMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(6.2, 6.8, 7.6),
  });
  const lairSpot = new THREE.Mesh(lairSpotGeo, lairSpotMat);
  lairSpot.position.set(0, 18, 0);
  lairScene.add(lairSpot);

  // Warm floor bounce disc directly below Airwolf from the illuminated cavern floor pool
  const floorBounceGeo = new THREE.SphereGeometry(3.8, 12, 10);
  const floorBounceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.65, 0.48, 0.30),
  });
  const floorBounce = new THREE.Mesh(floorBounceGeo, floorBounceMat);
  floorBounce.position.set(0, -18, 0);
  lairScene.add(floorBounce);

  const lairRT = pmrem.fromScene(lairScene, 0.04);

  skyGeo.dispose();
  skyMat.dispose();
  skyTex.dispose();
  sunSpotGeo.dispose();
  sunSpotMat.dispose();
  lairMat.dispose();
  lairTex.dispose();
  lairSpotGeo.dispose();
  lairSpotMat.dispose();
  floorBounceGeo.dispose();
  floorBounceMat.dispose();
  pmrem.dispose();

  return {
    sunsetEnvTex: sunsetRT.texture,
    lairEnvTex: lairRT.texture,
  };
}

// Lazy-loaded world, lighting, player aircraft, and Level 1 mission
let sunsetEnvTex = null;
let lairEnvTex = null;
let hemiLight = null;
let sunLight = null;
let rimLight = null;
let desert = null;
let windfox = null;
let mission = null;

// Dynamic Lair cavern-to-sunset lighting transition
const SUNSET_HEMI_SKY = new THREE.Color(0xffb884);
const SUNSET_HEMI_GND = new THREE.Color(0x3a1c2d);
const LAIR_HEMI_SKY = new THREE.Color(0x1e4478);
const LAIR_HEMI_GND = new THREE.Color(0x020408);
const SUNSET_FOG_COLOR = new THREE.Color(0x9a463d);
const LAIR_FOG_COLOR = new THREE.Color(0x040914);
const SUNSET_FOG_DENSITY = 0.00132;
const LAIR_FOG_DENSITY = 0.0115;
let lairLightClock = 0;

function updateLairLighting(pos, inLair, dt) {
  if (!desert || !hemiLight || !sunLight || !rimLight) return;
  lairLightClock += dt;
  const lair = desert.lair;
  if (lair && lair.beamMat) {
    lair.beamMat.uniforms.uTime.value = lairLightClock;
  }

  // Smooth depth factor: 1.0 on/near cavern floor, fading to 0.0 climbing out chimney (y=18..50)
  let lairDepth = 0;
  if (inLair) {
    const heightT = THREE.MathUtils.clamp((pos.y - 18) / 32, 0, 1);
    lairDepth = 1 - heightT * heightT * (3 - 2 * heightT);
  }

  // Exterior desert sunset lights smoothly extinguish inside the mountain cavern
  hemiLight.intensity = THREE.MathUtils.lerp(0.95, 0.06, lairDepth);
  hemiLight.color.copy(SUNSET_HEMI_SKY).lerp(LAIR_HEMI_SKY, lairDepth);
  hemiLight.groundColor.copy(SUNSET_HEMI_GND).lerp(LAIR_HEMI_GND, lairDepth);
  sunLight.intensity = THREE.MathUtils.lerp(2.65, 0.0, lairDepth);
  rimLight.intensity = THREE.MathUtils.lerp(0.88, 0.0, lairDepth);

  // Deep blue-black cavern atmosphere fog vs warm desert sunset haze
  if (scene.fog) {
    scene.fog.color.copy(SUNSET_FOG_COLOR).lerp(LAIR_FOG_COLOR, lairDepth);
    scene.fog.density = THREE.MathUtils.lerp(SUNSET_FOG_DENSITY, LAIR_FOG_DENSITY, lairDepth);
  }
  if (desert.setAerialFogMix) {
    desert.setAerialFogMix(1 - lairDepth);
  }

  // Swap IBL reflection environment for crisp overhead skylight glints inside the lair
  const useLairEnv = lairDepth > 0.45;
  const targetEnv = useLairEnv ? lairEnvTex : sunsetEnvTex;
  if (scene.environment !== targetEnv) {
    scene.environment = targetEnv;
  }
  scene.environmentIntensity = useLairEnv
    ? THREE.MathUtils.lerp(0.45, 0.88, (lairDepth - 0.45) / 0.55)
    : THREE.MathUtils.lerp(1.0, 0.45, lairDepth / 0.45);

  // Only cast overhead spotlight shadows while inside the lair (zero combat cost outside)
  if (lair && lair.spotLight) {
    lair.spotLight.castShadow = lairDepth > 0.05;
    lair.spotLight.intensity = THREE.MathUtils.lerp(42, 112, lairDepth);
  }
  if (lair && lair.mistLight) {
    lair.mistLight.intensity = THREE.MathUtils.lerp(6, 28, lairDepth);
  }
  if (lair && lair.beamMat) {
    lair.beamMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(0.35, 1.0, lairDepth);
  }
}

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
let flightModeToggleQueued = false;
let rotorSpoolToggleQueued = false;
let filmCadenceToggleQueued = false;
let missileFireQueued = false;
let mouseFireCannon = false;

const preventedKeys = new Set([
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

let controlsVisible = true;
let levelStarted = false;
let shadersCompiled = false;
let needsStaticRender = true;
let selectedMissionIdx = 0;
let preferredStartView = 'external';
let lastLoadPctStr = '';

// 4-second rotating-helicopter loading screen & staged lazy-loading state
const LOADING_DURATION_SEC = 4.0;
let loadingActive = false;
let loadingReady = false;
let loadingElapsed = 0;
let lazyStage = 0;
let lazyStagePending = false;
let worldReady = false;
let lastLoadingPctInt = -1;
let lastLoadingStatusText = '';

const MISSIONS = [
  {
    id: 'level1',
    mode: 'level1',
    playable: true,
    code: 'MISSION 01',
    title: "JENSEN'S MISTAKE",
    sector: 'MONUMENT CANYON · INTERCEPT CORRIDOR',
    summary: 'Loading tactical dossier...',
    goals: ['Stand by for FIRM mission briefing...'],
    badge: 'READY',
    badgeClass: 'badge-ready',
    threat: 'HIGH',
    sub: 'NORTHERN CANYON · 1 CONVOY (6 TARGETS)',
  },
  {
    id: 'freeflight',
    mode: 'freeflight',
    playable: true,
    code: 'FREE FLIGHT',
    title: 'CANYON RECON',
    sector: 'MONUMENT CANYON · OPEN AIRSPACE',
    summary:
      'Unrestricted tactical flight sortie from the Airwolf Lair. Test Mach-1 300 MPH turbojet runs, 360° loop-the-loops (Hold F + S), barrel rolls (Hold F + Q/E), Mouse-Cyclic (B), or full ACRO mode (H) with no enemy convoys.',
    goals: [
      'Climb out of the Airwolf Lair chimney (HOLD SPACE) & retract landing gear (G)',
      'Hold F for 300 MPH level Turbo, F + S for a 360° loop-the-loop, or F + Q/E to barrel roll',
      'Press H for full ACRO mode, or B to toggle Mouse-Cyclic virtual flight stick',
      'Toggle External / Cockpit view (TAB) & press ESC to return to Mission Console',
    ],
    badge: 'SANDBOX',
    badgeClass: 'badge-sandbox',
    threat: 'NONE',
    sub: 'OPEN FLIGHT · LAIR & CANYONS',
  },
  {
    id: 'level2',
    mode: 'level1',
    playable: false,
    code: 'MISSION 02',
    title: 'DESERT INTERCEPT',
    sector: 'SECTOR 07 · CLASSIFIED CORRIDOR',
    summary:
      'Encrypted FIRM dossier awaiting final satellite tasking. Long-range supersonic pursuit and radar-guided air-to-air defense sweep pending clearance.',
    goals: [
      'Operation clearance locked pending upcoming sortie deployment',
      'Select MISSION 01 or FREE FLIGHT to launch immediately',
    ],
    badge: 'CLASSIFIED',
    badgeClass: 'badge-locked',
    threat: 'EXTREME',
    sub: 'LOCKED · UPCOMING SORTIE',
  },
  {
    id: 'level3',
    mode: 'level1',
    playable: false,
    code: 'MISSION 03',
    title: 'REDLINE ESCORT',
    sector: 'BLACK ROCK PASS · NIGHTFALL',
    summary:
      'Classified deep-canyon extraction and EW suppression corridor under heavy SAM coverage. Awaiting FIRM authorization.',
    goals: [
      'Operation clearance locked pending upcoming sortie deployment',
      'Select MISSION 01 or FREE FLIGHT to launch immediately',
    ],
    badge: 'CLASSIFIED',
    badgeClass: 'badge-locked',
    threat: 'CRITICAL',
    sub: 'LOCKED · UPCOMING SORTIE',
  },
];

const missionCardButtons = [];

function isFullscreenSupported() {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement;
  return Boolean(
    document.fullscreenEnabled ||
      document.webkitFullscreenEnabled ||
      (el && (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'))
  );
}

function isFullscreenActive() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
}

function toggleFullscreen() {
  if (!isFullscreenSupported()) return;
  try {
    if (isFullscreenActive()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        const res = exit.call(document);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } else {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        const res = req.call(el);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    }
  } catch {
    // Ignore fullscreen permission errors
  }
}

function syncOptionButtons() {
  if (optViewBtnEl) {
    optViewBtnEl.textContent =
      preferredStartView === 'cockpit' ? 'START VIEW: COCKPIT' : 'START VIEW: EXTERNAL';
  }
  if (optAudioBtnEl) {
    optAudioBtnEl.textContent = cockpitAudio.muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
  }
  const fsSupported = isFullscreenSupported();
  const fsLabel = isFullscreenActive() ? 'FULLSCREEN: ON' : 'FULLSCREEN: OFF';
  if (optFullscreenBtnEl) {
    optFullscreenBtnEl.style.display = fsSupported ? '' : 'none';
    optFullscreenBtnEl.textContent = fsLabel;
  }
  if (hudPauseFullscreenBtnEl) {
    hudPauseFullscreenBtnEl.style.display = fsSupported ? '' : 'none';
    hudPauseFullscreenBtnEl.textContent = fsLabel;
  }
}

document.addEventListener('fullscreenchange', syncOptionButtons);
document.addEventListener('webkitfullscreenchange', syncOptionButtons);

let dossierTypeTimer = null;
let toastTypeTimer = null;

function cancelDossierTypewriter() {
  if (dossierTypeTimer !== null) {
    clearInterval(dossierTypeTimer);
    dossierTypeTimer = null;
  }
}

function cancelToastTypewriter() {
  if (toastTypeTimer !== null) {
    clearInterval(toastTypeTimer);
    toastTypeTimer = null;
  }
}

function typewriteToast(el, text, msPerChar = 24) {
  cancelToastTypewriter();
  if (!el) return;
  if (!text) {
    el.textContent = '';
    return;
  }
  el.textContent = '';
  let i = 0;
  toastTypeTimer = setInterval(() => {
    const ch = text[i++];
    el.textContent += ch;
    cockpitAudio.playTypingChar(ch, 0.065);
    if (i >= text.length) {
      cancelToastTypewriter();
    }
  }, msPerChar);
}

function selectMission(index, { animate = true } = {}) {
  cancelDossierTypewriter();
  selectedMissionIdx = Math.max(0, Math.min(MISSIONS.length - 1, index));
  const m = MISSIONS[selectedMissionIdx];

  for (let i = 0; i < missionCardButtons.length; i++) {
    const btn = missionCardButtons[i];
    const selected = i === selectedMissionIdx;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  }

  if (levelCodeEl) levelCodeEl.textContent = m.code || '';
  if (levelTitleEl) levelTitleEl.textContent = m.title || '';
  if (levelSectorEl) levelSectorEl.textContent = m.sector || '';
  if (levelLaunchBtnEl) {
    levelLaunchBtnEl.disabled = !m.playable;
    levelLaunchBtnEl.textContent = m.playable ? 'LAUNCH MISSION' : 'CLASSIFIED — LOCKED';
  }

  const summaryText = m.summary || '';
  const goalsList = Array.isArray(m.goals) ? m.goals : [];

  if (!animate) {
    if (levelSummaryEl) levelSummaryEl.textContent = summaryText;
    if (levelGoalsEl) {
      levelGoalsEl.innerHTML = '';
      for (let i = 0; i < goalsList.length; i++) {
        const li = document.createElement('li');
        li.textContent = goalsList[i];
        levelGoalsEl.appendChild(li);
      }
    }
    return;
  }

  // Queue summary + objective lines for sequential character-by-character reveal
  const segments = [];
  if (levelSummaryEl) {
    levelSummaryEl.textContent = '';
    if (summaryText) segments.push({ el: levelSummaryEl, text: summaryText });
  }
  if (levelGoalsEl) {
    levelGoalsEl.innerHTML = '';
    for (let i = 0; i < goalsList.length; i++) {
      const li = document.createElement('li');
      li.textContent = '';
      levelGoalsEl.appendChild(li);
      if (goalsList[i]) segments.push({ el: li, text: goalsList[i] });
    }
  }

  if (segments.length === 0) return;

  let segIdx = 0;
  let charIdx = 0;
  dossierTypeTimer = setInterval(() => {
    const seg = segments[segIdx];
    const ch = seg.text[charIdx++];
    seg.el.textContent += ch;
    cockpitAudio.playTypingChar(ch, 0.07);
    if (charIdx >= seg.text.length) {
      segIdx++;
      charIdx = 0;
      if (segIdx >= segments.length) {
        cancelDossierTypewriter();
      }
    }
  }, 20);
}

function renderMissionList() {
  if (!missionListEl) return;
  missionListEl.innerHTML = '';
  missionCardButtons.length = 0;

  for (let i = 0; i < MISSIONS.length; i++) {
    const m = MISSIONS[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `mission-item${m.playable ? '' : ' is-locked'}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', i === selectedMissionIdx ? 'true' : 'false');
    btn.innerHTML =
      `<div class="mission-item-top">` +
      `<span class="mission-item-code">${m.code}</span>` +
      `<span class="mission-badge ${m.badgeClass}">${m.badge}</span>` +
      `</div>` +
      `<div class="mission-item-title">${m.title}</div>` +
      `<div class="mission-item-sub">${m.sub}</div>`;

    btn.addEventListener('click', () => {
      selectMission(i);
    });
    btn.addEventListener('dblclick', () => {
      selectMission(i);
      if (m.playable) {
        launchSelectedMission();
      }
    });

    missionListEl.appendChild(btn);
    missionCardButtons.push(btn);
  }
}

function clearInputState() {
  keys.clear();
  mouseFireCannon = false;
  setMouseCyclic(false);
  gearToggleQueued = false;
  weaponsToggleQueued = false;
  flightModeToggleQueued = false;
  rotorSpoolToggleQueued = false;
  filmCadenceToggleQueued = false;
  missileFireQueued = false;
  prevGpButtons.fill(0);
}

function resetChaseCameraState() {
  chasePos.set(0, 4.2, 13.5);
  chaseTarget.set(0, 2.2, 0);
  chaseUp.set(0, 1, 0);
  camera.up.set(0, 1, 0);
  aeroBlend = 0;
}

// 3-second orbiting aerial mission intro camera state
const LEVEL_INTRO_DURATION_SEC = 3.0;
const LEVEL_INTRO_START_ANGLE = 0.52;
const LEVEL_INTRO_SWEEP_RAD = 0.92;
const INTRO_IDLE_INPUT = Object.freeze({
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
let levelIntroActive = false;
let levelIntroElapsed = 0;
let gamePaused = false;

function setGamePaused(paused) {
  const next = Boolean(paused) && levelStarted;
  if (gamePaused === next) return;
  gamePaused = next;
  if (next) {
    if (levelIntroActive) {
      endLevelIntro({ restoreHeloView: true });
    }
    clearInputState();
    cockpitAudio.setCannonFiring(false);
    if (cockpitAudio.ctx && cockpitAudio.ctx.state === 'running') {
      cockpitAudio.ctx.suspend().catch(() => {});
    }
    syncOptionButtons();
    if (hudPauseEl) {
      hudPauseEl.classList.remove('is-hidden');
    }
  } else {
    if (hudPauseEl) {
      hudPauseEl.classList.add('is-hidden');
    }
    if (levelStarted && !cockpitAudio.muted && cockpitAudio.ctx && cockpitAudio.ctx.state === 'suspended') {
      cockpitAudio.ctx.resume().catch(() => {});
    }
  }
}

let dissolveRafId = null;

function cancelMissionDissolve() {
  if (dissolveRafId !== null) {
    cancelAnimationFrame(dissolveRafId);
    dissolveRafId = null;
  }
  if (missionDissolveCanvasEl) {
    missionDissolveCanvasEl.classList.remove('is-active', 'is-fading');
  }
}

function triggerMissionDissolve() {
  if (!missionDissolveCanvasEl || !missionDissolveCtx || !canvas) return;
  cancelMissionDissolve();
  if (canvas.width > 0 && canvas.height > 0) {
    missionDissolveCanvasEl.width = canvas.width;
    missionDissolveCanvasEl.height = canvas.height;
    missionDissolveCtx.drawImage(canvas, 0, 0);
    missionDissolveCanvasEl.classList.add('is-active');
    void missionDissolveCanvasEl.offsetWidth;
    dissolveRafId = requestAnimationFrame(() => {
      dissolveRafId = null;
      missionDissolveCanvasEl.classList.remove('is-active');
      missionDissolveCanvasEl.classList.add('is-fading');
    });
  }
}

function startLevelIntro(missionMeta) {
  cancelMissionDissolve();
  levelIntroActive = true;
  levelIntroElapsed = 0;
  setViewMode('external');
  if (hudEl) {
    hudEl.classList.add('is-intro-cinematic');
  }
  if (missionIntroCodeEl) {
    missionIntroCodeEl.textContent = (missionMeta && missionMeta.code) || '';
  }
  if (missionIntroTitleEl) {
    missionIntroTitleEl.textContent = (missionMeta && missionMeta.title) || '';
  }
  if (missionIntroOverlayEl) {
    missionIntroOverlayEl.setAttribute('aria-hidden', 'false');
    missionIntroOverlayEl.classList.add('is-visible');
  }
  camera.fov = 56;
  camera.updateProjectionMatrix();
  updateLevelIntroCamera(0);
}

function updateLevelIntroCamera(t) {
  const angle = LEVEL_INTRO_START_ANGLE + t * LEVEL_INTRO_SWEEP_RAD;
  const radius = THREE.MathUtils.lerp(205, 168, t);
  const camY = THREE.MathUtils.lerp(116, 92, t);
  camera.position.set(Math.sin(angle) * radius, camY, Math.cos(angle) * radius);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 32, 0);
}

function endLevelIntro({ restoreHeloView = true } = {}) {
  if (!levelIntroActive) return;
  levelIntroActive = false;
  levelIntroElapsed = 0;
  if (missionIntroOverlayEl) {
    missionIntroOverlayEl.classList.remove('is-visible');
    missionIntroOverlayEl.setAttribute('aria-hidden', 'true');
  }
  if (hudEl) {
    hudEl.classList.remove('is-intro-cinematic');
  }
  if (restoreHeloView && windfox && desert) {
    clearInputState();
    resetOrbitCamera();
    resetChaseCameraState();
    setViewMode(preferredStartView);
    camera.fov = viewMode === 'cockpit' ? 66 : 60;
    camera.updateProjectionMatrix();
    updateLairLighting(windfox.state.position, windfox.state.inLair, 0);
    desert.update(windfox.state.position, 0);
    updateHUD();
  }
}

function openMissionMenu() {
  cancelMissionDissolve();
  setGamePaused(false);
  endLevelIntro({ restoreHeloView: false });
  levelStarted = false;
  needsStaticRender = true;
  clearInputState();
  setGamePaused(false);
  cancelDossierTypewriter();
  cancelToastTypewriter();
  if (viewMode === 'cockpit') {
    setViewMode('external');
  }
  cockpitAudio.setCannonFiring(false);
  if (cockpitAudio.ctx && cockpitAudio.ctx.state === 'running') {
    cockpitAudio.ctx.suspend().catch(() => {});
  }
  resetOrbitCamera();
  windfox.resetToLair();
  const cur = MISSIONS[selectedMissionIdx];
  mission.reset(cur && cur.playable ? cur.mode : 'level1');
  resetChaseCameraState();
  lastCrashVisible = null;
  menuGrid.resize(viewportWidth, viewportHeight);
  menuGrid.skipIntro();
  setMenuShowcaseActive(false);
  selectMission(selectedMissionIdx, { animate: false });
  menuMusic.setMuted(cockpitAudio.muted);
  menuMusic.start({ reset: true });
  syncOptionButtons();
  attitudeHud.update(windfox.state, viewMode);
  if (levelScreenEl) {
    levelScreenEl.classList.remove('is-hidden');
  }
  hideGunImpactProjection();
}

function launchSelectedMission() {
  if (!isAuthenticated || levelStarted || loadingActive || !worldReady || !windfox || !mission) return;
  const selected = MISSIONS[selectedMissionIdx];
  if (!selected || !selected.playable) return;

  clearInputState();
  setGamePaused(false);
  cancelDossierTypewriter();
  cancelToastTypewriter();
  windfox.resetToLair();
  mission.reset(selected.mode);
  resetOrbitCamera();
  resetChaseCameraState();
  setViewMode('external');
  lastCrashVisible = null;
  levelStarted = true;
  setMenuShowcaseActive(false);
  if (levelScreenEl) {
    levelScreenEl.classList.add('is-hidden');
  }
  menuMusic.stop(320);
  cockpitAudio.unlock();
  startLevelIntro(selected);
}

function setLoadingVisuals(progress01, statusText, isReady) {
  const pctInt = Math.max(0, Math.min(100, Math.round(progress01 * 100)));
  if (pctInt !== lastLoadingPctInt) {
    lastLoadingPctInt = pctInt;
    if (loadingBarFillEl) {
      loadingBarFillEl.style.width = `${pctInt}%`;
    }
    if (loadingBarTrackEl) {
      loadingBarTrackEl.setAttribute('aria-valuenow', String(pctInt));
    }
    if (loadingPctEl) {
      loadingPctEl.textContent = `${pctInt}%`;
    }
  }
  if (statusText !== lastLoadingStatusText) {
    lastLoadingStatusText = statusText;
    if (loadingStatusEl) {
      loadingStatusEl.textContent = statusText;
    }
  }
  if (levelScreenEl) {
    levelScreenEl.classList.toggle('loading-ready', Boolean(isReady));
  }
}

function startLoadingScreen() {
  loadingActive = true;
  loadingReady = false;
  loadingElapsed = 0;
  lastLoadingPctInt = -1;
  lastLoadingStatusText = '';
  if (levelScreenEl) {
    levelScreenEl.classList.add('loading-active');
    levelScreenEl.classList.remove('loading-ready');
  }
  if (loadingScreenEl) {
    loadingScreenEl.setAttribute('aria-hidden', 'false');
  }
  setLoadingVisuals(0, 'INITIALIZING AIRWOLF...', false);
  menuShowcase.setLoadingMode(true);
  menuShowcase.setActive(true);
  menuMusic.start();
}

function dismissLoadingScreen() {
  if (!loadingActive || !loadingReady) return;
  loadingActive = false;
  if (levelScreenEl) {
    levelScreenEl.classList.remove('loading-active');
    levelScreenEl.classList.remove('loading-ready');
  }
  if (loadingScreenEl) {
    loadingScreenEl.setAttribute('aria-hidden', 'true');
  }
  menuShowcase.setActive(false);
  menuShowcase.setLoadingMode(false);
  cockpitAudio.unlock();
  menuGrid.playIntro();
  menuMusic.start();
  syncOptionButtons();
}

function stepLazyLoad(elapsed) {
  if (lazyStagePending || worldReady) return;

  if (lazyStage === 0 && elapsed >= 0.2) {
    lazyStagePending = true;
    import('./terrain.js')
      .then(({ createDesertWorld, SUN_DIRECTION }) => {
        const envs = createEnvironments(SUN_DIRECTION);
        sunsetEnvTex = envs.sunsetEnvTex;
        lairEnvTex = envs.lairEnvTex;
        scene.environment = lairEnvTex;
        scene.environmentIntensity = 0.85;

        hemiLight = new THREE.HemisphereLight(0xffb884, 0x3a1c2d, 0.95);
        hemiLight.matrixAutoUpdate = false;
        hemiLight.updateMatrix();
        scene.add(hemiLight);

        sunLight = new THREE.DirectionalLight(0xffd292, 2.65);
        sunLight.position.copy(SUN_DIRECTION).multiplyScalar(420);
        sunLight.matrixAutoUpdate = false;
        sunLight.updateMatrix();
        scene.add(sunLight);

        rimLight = new THREE.DirectionalLight(0x76b0ff, 0.88);
        rimLight.position.set(-SUN_DIRECTION.x * 260, 110, -SUN_DIRECTION.z * 260);
        rimLight.matrixAutoUpdate = false;
        rimLight.updateMatrix();
        scene.add(rimLight);

        desert = createDesertWorld(scene);
        lazyStage = 1;
        lazyStagePending = false;
      })
      .catch((err) => {
        console.error('Failed to lazy-load terrain:', err);
        lazyStagePending = false;
      });
    return;
  }

  if (lazyStage === 1 && elapsed >= 1.15) {
    lazyStagePending = true;
    import('./helicopter.js')
      .then(({ createWindFox }) => {
        windfox = createWindFox();
        scene.add(windfox.group);
        scene.add(windfox.debrisGroup);
        scene.add(windfox.groundEffectsGroup);
        lazyStage = 2;
        lazyStagePending = false;
      })
      .catch((err) => {
        console.error('Failed to lazy-load helicopter:', err);
        lazyStagePending = false;
      });
    return;
  }

  if (lazyStage === 2 && elapsed >= 2.05) {
    lazyStagePending = true;
    import('./mission.js')
      .then(({ createLevel1Mission }) => {
        mission = createLevel1Mission(scene, desert.getGroundHeight, cockpitAudio);
        MISSIONS[0].title = mission.briefing.title;
        MISSIONS[0].sector = mission.briefing.sector;
        MISSIONS[0].summary = mission.briefing.summary;
        MISSIONS[0].goals = mission.briefing.goals;
        renderMissionList();
        selectMission(selectedMissionIdx, { animate: false });
        lazyStage = 3;
        lazyStagePending = false;
      })
      .catch((err) => {
        console.error('Failed to lazy-load mission:', err);
        lazyStagePending = false;
      });
    return;
  }

  if (
    lazyStage === 3 &&
    elapsed >= 2.95 &&
    windfox &&
    windfox.state.modelLoaded &&
    desert &&
    desert.lair.loaded
  ) {
    shadersCompiled = true;
    renderer.compile(scene, camera);
    desert.update(windfox.state.position, 0);
    updateLairLighting(windfox.state.position, windfox.state.inLair, 0);
    camera.lookAt(chaseTarget);
    updateHUD();
    renderer.render(scene, camera);
    needsStaticRender = false;
    lazyStage = 4;
    worldReady = true;
  }
}

renderMissionList();
selectMission(0, { animate: false });
syncOptionButtons();

if (isAuthenticated) {
  if (levelScreenEl) levelScreenEl.classList.remove('auth-locked');
  if (authGateEl) authGateEl.classList.add('is-hidden');
  startLoadingScreen();
} else {
  if (levelScreenEl) levelScreenEl.classList.add('auth-locked');
  if (authGateEl) authGateEl.classList.remove('is-hidden');
  if (authInputEl) {
    requestAnimationFrame(() => authInputEl.focus());
  }
}

if (loadingStartPromptEl) {
  loadingStartPromptEl.addEventListener('click', (event) => {
    event.stopPropagation();
    dismissLoadingScreen();
  });
}

if (authFormEl) {
  authFormEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    cockpitAudio.unlock();
    menuMusic.prime();
    const entered = (authInputEl ? authInputEl.value : '').trim().toLowerCase();
    let matched = false;
    try {
      matched = (await sha256Hex(entered)) === ACCESS_HASH_HEX;
    } catch {
      matched = false;
    }
    if (isAuthenticated) return;
    if (matched) {
      setAccessCookie();
      isAuthenticated = true;
      if (authErrorEl) authErrorEl.textContent = '';
      authFormEl.classList.remove('is-error');
      if (authInputEl) {
        authInputEl.value = '';
        authInputEl.blur();
      }
      if (authGateEl) authGateEl.classList.add('is-hidden');
      if (levelScreenEl) levelScreenEl.classList.remove('auth-locked');
      startLoadingScreen();
      syncOptionButtons();
    } else {
      menuMusic.stop(0);
      if (authErrorEl) authErrorEl.textContent = 'ACCESS DENIED';
      authFormEl.classList.remove('is-error');
      void authFormEl.offsetWidth;
      authFormEl.classList.add('is-error');
      if (authInputEl) {
        authInputEl.focus();
        authInputEl.select();
      }
    }
  });
}

if (authInputEl) {
  authInputEl.addEventListener('input', () => {
    if (authErrorEl && authErrorEl.textContent) {
      authErrorEl.textContent = '';
    }
    if (authFormEl) {
      authFormEl.classList.remove('is-error');
    }
  });
}

if (optViewBtnEl) {
  optViewBtnEl.addEventListener('click', () => {
    preferredStartView = preferredStartView === 'external' ? 'cockpit' : 'external';
    syncOptionButtons();
  });
}

if (optAudioBtnEl) {
  optAudioBtnEl.addEventListener('click', () => {
    cockpitAudio.unlock();
    if (!cockpitAudio.muted && !levelStarted && menuMusic.awaitingGesture) {
      menuMusic.start();
    } else {
      cockpitAudio.toggleMute();
      menuMusic.setMuted(cockpitAudio.muted);
    }
    syncOptionButtons();
  });
}

if (optFullscreenBtnEl) {
  optFullscreenBtnEl.addEventListener('click', () => {
    toggleFullscreen();
  });
}

if (hudPauseResumeBtnEl) {
  hudPauseResumeBtnEl.addEventListener('click', () => {
    setGamePaused(false);
  });
}

if (hudPauseFullscreenBtnEl) {
  hudPauseFullscreenBtnEl.addEventListener('click', () => {
    toggleFullscreen();
  });
}

if (hudPauseMenuBtnEl) {
  hudPauseMenuBtnEl.addEventListener('click', () => {
    openMissionMenu();
  });
}

if (levelLaunchBtnEl) {
  levelLaunchBtnEl.addEventListener('click', () => {
    launchSelectedMission();
  });
}

if (menuLogoBtnEl) {
  menuLogoBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenuShowcaseActive(!menuShowcase.isActive());
  });
}

if (menuReplayIntroBtnEl) {
  menuReplayIntroBtnEl.addEventListener('click', (event) => {
    event.stopPropagation();
    setMenuShowcaseActive(false);
    menuGrid.playIntro();
  });
}

if (levelScreenEl) {
  levelScreenEl.addEventListener('click', () => {
    if (!isAuthenticated || loadingActive) return;
    if (menuGrid.isIntroActive()) {
      menuGrid.skipIntro();
    }
  });
}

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
  clearInputState();
  setGamePaused(false);
  cancelDossierTypewriter();
  cancelToastTypewriter();
  if (viewMode === 'cockpit') {
    setViewMode('external');
  }
  resetOrbitCamera();
  windfox.resetToLair();
  const selected = MISSIONS[selectedMissionIdx];
  mission.reset(selected && selected.playable ? selected.mode : 'level1');
  resetChaseCameraState();
  lastCrashVisible = null;
  levelStarted = true;
  startLevelIntro(selected);
}

window.addEventListener('keydown', (event) => {
  if (!levelStarted) {
    if (!isAuthenticated) return;
    if (loadingActive) {
      if (
        loadingReady &&
        !event.repeat &&
        event.key !== 'Shift' &&
        event.key !== 'Control' &&
        event.key !== 'Alt' &&
        event.key !== 'Meta'
      ) {
        event.preventDefault();
        dismissLoadingScreen();
      }
      return;
    }
    if (menuGrid.isIntroActive()) {
      if (
        !event.repeat &&
        event.key !== 'Shift' &&
        event.key !== 'Control' &&
        event.key !== 'Alt' &&
        event.key !== 'Meta'
      ) {
        event.preventDefault();
        menuGrid.skipIntro();
      }
      return;
    }
    if (event.code === 'KeyM') {
      event.preventDefault();
      if (!event.repeat) {
        cockpitAudio.unlock();
        cockpitAudio.toggleMute();
        menuMusic.setMuted(cockpitAudio.muted);
        syncOptionButtons();
      }
      return;
    }
    if (menuShowcase.isActive()) {
      if (!event.repeat && (event.code === 'Escape' || event.code === 'Space' || event.code === 'Enter')) {
        event.preventDefault();
        setMenuShowcaseActive(false);
      }
      return;
    }
    if (event.code === 'ArrowUp' || event.code === 'KeyW') {
      event.preventDefault();
      if (!event.repeat) {
        selectMission((selectedMissionIdx - 1 + MISSIONS.length) % MISSIONS.length);
      }
      return;
    }
    if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      event.preventDefault();
      if (!event.repeat) {
        selectMission((selectedMissionIdx + 1) % MISSIONS.length);
      }
      return;
    }
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) {
        launchSelectedMission();
      }
      return;
    }
    return;
  }
  if (event.code === 'Escape') {
    event.preventDefault();
    if (!event.repeat) {
      setGamePaused(!gamePaused);
    }
    return;
  }
  if (gamePaused) {
    if (!event.repeat && event.code === 'Enter') {
      event.preventDefault();
      openMissionMenu();
    }
    return;
  }
  if (levelIntroActive) {
    return;
  }
  if (preventedKeys.has(event.code) || (event.ctrlKey && !event.metaKey)) {
    event.preventDefault();
  }
  cockpitAudio.unlock();
  if (!event.repeat) {
    if (event.code === 'KeyG') gearToggleQueued = true;
    if (event.code === 'KeyX') weaponsToggleQueued = true;
    if (event.code === 'KeyH') flightModeToggleQueued = true;
    if (event.code === 'KeyB') setMouseCyclic(!mouseCyclicEnabled);
    if (event.code === 'KeyK') missileFireQueued = true;
    if (event.code === 'KeyP' && (mission.state.complete || windfox.state.crashed)) {
      if (windfox.state.crashed) {
        relaunchFromLair();
      } else {
        openMissionMenu();
      }
    }
    if (event.code === 'KeyR') rotorSpoolToggleQueued = true;
    if (event.code === 'KeyC') filmCadenceToggleQueued = true;
    if (event.code === 'KeyV') resetOrbitCamera();
    if (event.code === 'KeyM') {
      cockpitAudio.toggleMute();
      menuMusic.setMuted(cockpitAudio.muted);
      syncOptionButtons();
    }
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
    openMissionMenu();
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
  setMouseCyclic(false);
});

let mouseCyclicEnabled = false;
let mouseStickX = 0;
let mouseStickY = 0;
let lastReticleStickTransform = '';
let lastMouseCyclicCls = false;

function setMouseCyclic(enabled) {
  const next = Boolean(enabled) && levelStarted;
  if (mouseCyclicEnabled === next && !enabled) {
    mouseStickX = 0;
    mouseStickY = 0;
    return;
  }
  mouseCyclicEnabled = next;
  mouseStickX = 0;
  mouseStickY = 0;
  if (next) {
    try {
      if (canvas.requestPointerLock && document.pointerLockElement !== canvas) {
        const p = canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch {
      // Relative pointer fallback still works when pointer lock is unavailable
    }
  } else if (typeof document !== 'undefined' && document.pointerLockElement === canvas) {
    try {
      document.exitPointerLock?.();
    } catch {
      // Ignore pointer lock exit errors
    }
  }
  if (hudEl && lastMouseCyclicCls !== mouseCyclicEnabled) {
    lastMouseCyclicCls = mouseCyclicEnabled;
    hudEl.classList.toggle('mouse-cyclic', mouseCyclicEnabled);
  }
}

document.addEventListener('pointerlockchange', () => {
  if (mouseCyclicEnabled && document.pointerLockElement !== canvas) {
    setMouseCyclic(false);
  }
});

const GAMEPAD_DEADZONE = 0.12;
const prevGpButtons = new Uint8Array(16);

function applyDeadzone(value, deadzone = GAMEPAD_DEADZONE) {
  if (!Number.isFinite(value)) return 0;
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  return value < 0 ? -scaled : scaled;
}

function getActiveGamepad() {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  const pads = navigator.getGamepads();
  if (!pads) return null;
  for (let i = 0; i < pads.length; i++) {
    const gp = pads[i];
    if (gp && gp.connected) return gp;
  }
  return null;
}

function isGamepadBtnPressed(gp, index) {
  const btn = gp.buttons && gp.buttons[index];
  return Boolean(btn && (btn.pressed || btn.value > 0.35));
}

const inputState = {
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

function readInput(dt = 0.016) {
  const kbThrust =
    (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
    (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const kbYaw =
    (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) -
    (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  const kbStrafe = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  const kbVertical =
    (keys.has('Space') ? 1 : 0) -
    (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0);

  if (mouseCyclicEnabled) {
    const stickDecay = Math.exp(-(windfox.state.flightMode === 'acro' ? 0.85 : 2.2) * dt);
    mouseStickX *= stickDecay;
    mouseStickY *= stickDecay;
    if (Math.abs(mouseStickX) < 0.005) mouseStickX = 0;
    if (Math.abs(mouseStickY) < 0.005) mouseStickY = 0;
  } else {
    mouseStickX = 0;
    mouseStickY = 0;
  }
  const msThrust = mouseCyclicEnabled ? applyDeadzone(mouseStickY, 0.04) : 0;
  const msStrafe = mouseCyclicEnabled ? applyDeadzone(mouseStickX, 0.04) : 0;

  let gpThrust = 0;
  let gpYaw = 0;
  let gpStrafe = 0;
  let gpVertical = 0;
  let gpTurbo = false;
  let gpAcro = false;
  let gpCannon = false;
  let gpFireMissile = false;
  let gpToggleGear = false;
  let gpToggleFlightMode = false;
  let gpToggleWeapons = false;
  let gpToggleViewMode = false;

  const gp = getActiveGamepad();
  if (gp) {
    gpThrust = applyDeadzone(-(gp.axes[3] ?? 0));
    gpStrafe = applyDeadzone(gp.axes[2] ?? 0);
    gpYaw = applyDeadzone(-(gp.axes[0] ?? 0));
    gpVertical = applyDeadzone(-(gp.axes[1] ?? 0));

    gpTurbo = isGamepadBtnPressed(gp, 7) || isGamepadBtnPressed(gp, 0);
    gpAcro = isGamepadBtnPressed(gp, 2);
    gpCannon = isGamepadBtnPressed(gp, 5);

    const b1 = isGamepadBtnPressed(gp, 1); // B -> toggleFlightMode
    const b3 = isGamepadBtnPressed(gp, 3); // Y -> toggleGear
    const b4 = isGamepadBtnPressed(gp, 4); // LB -> toggleWeapons
    const b6 = isGamepadBtnPressed(gp, 6); // LT -> fireMissile
    const b8 = isGamepadBtnPressed(gp, 8); // Back/Select -> toggleViewMode

    gpToggleFlightMode = b1 && !prevGpButtons[1];
    gpToggleGear = b3 && !prevGpButtons[3];
    gpToggleWeapons = b4 && !prevGpButtons[4];
    gpFireMissile = b6 && !prevGpButtons[6];
    gpToggleViewMode = b8 && !prevGpButtons[8];

    prevGpButtons[1] = b1 ? 1 : 0;
    prevGpButtons[3] = b3 ? 1 : 0;
    prevGpButtons[4] = b4 ? 1 : 0;
    prevGpButtons[6] = b6 ? 1 : 0;
    prevGpButtons[8] = b8 ? 1 : 0;
  } else {
    prevGpButtons.fill(0);
  }

  inputState.thrust = THREE.MathUtils.clamp(kbThrust + gpThrust + msThrust, -1, 1);
  inputState.yaw = THREE.MathUtils.clamp(kbYaw + gpYaw, -1, 1);
  inputState.strafe = THREE.MathUtils.clamp(kbStrafe + gpStrafe + msStrafe, -1, 1);
  inputState.vertical = THREE.MathUtils.clamp(kbVertical + gpVertical, -1, 1);
  inputState.analogCyclic = Boolean(
    (mouseCyclicEnabled && (Math.abs(msThrust) > 0 || Math.abs(msStrafe) > 0)) ||
      Math.abs(gpThrust) > 0 ||
      Math.abs(gpStrafe) > 0
  );

  inputState.turboHeld = keys.has('KeyF') || gpTurbo;
  inputState.acroHold = keys.has('ControlLeft') || keys.has('ControlRight') || gpAcro;
  inputState.fireCannon = mouseFireCannon || keys.has('KeyJ') || gpCannon;
  inputState.fireMissile = missileFireQueued || gpFireMissile;
  missileFireQueued = false;

  inputState.toggleGear = gearToggleQueued || gpToggleGear;
  inputState.toggleWeapons = weaponsToggleQueued || gpToggleWeapons;
  inputState.toggleFlightMode = flightModeToggleQueued || gpToggleFlightMode;
  inputState.toggleRotorSpool = rotorSpoolToggleQueued;
  inputState.toggleFilmCadence = filmCadenceToggleQueued;
  gearToggleQueued = false;
  weaponsToggleQueued = false;
  flightModeToggleQueued = false;
  rotorSpoolToggleQueued = false;
  filmCadenceToggleQueued = false;

  if (gpToggleViewMode) {
    toggleViewMode();
  }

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
    const {
      position,
      yaw,
      orientation,
      inLair,
      crashed,
      inverted = false,
      turbo,
      acroActive = false,
    } = windfox.state;
    const inChimney = inLair && position.y < desert.lair.rimY + 2;
    if (orientation && !crashed && !inChimney) {
      updateChaseRigBasis(
        yaw,
        orientation,
        crashed,
        inChimney,
        inverted,
        turbo,
        acroActive,
        0,
        true
      );
      const cosOY = Math.cos(orbitYaw);
      const sinOY = Math.sin(orbitYaw);
      const cosOP = Math.cos(orbitPitch);
      const sinOP = Math.sin(orbitPitch);
      chasePos
        .copy(position)
        .addScaledVector(armForward, -cosOY * cosOP * orbitDistance)
        .addScaledVector(armRight, sinOY * cosOP * orbitDistance)
        .addScaledVector(armUp, sinOP * orbitDistance);
      chaseTarget.copy(position).addScaledVector(armForward, 14);
      chaseUp.copy(armUp);
    } else {
      const totalYaw = yaw + orbitYaw;
      const horizDist = Math.cos(orbitPitch) * orbitDistance;
      chasePos.set(
        position.x + Math.sin(totalYaw) * horizDist,
        position.y + Math.sin(orbitPitch) * orbitDistance,
        position.z + Math.cos(totalYaw) * horizDist
      );
      chaseTarget.copy(position);
      chaseUp.set(0, 1, 0);
      aeroBlend = 0;
    }
    camera.up.copy(chaseUp);
  }
}

function toggleViewMode() {
  setViewMode(viewMode === 'cockpit' ? 'external' : 'cockpit');
}

function resetOrbitCamera() {
  mouseStickX = 0;
  mouseStickY = 0;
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
  if (isOrbitDragging) {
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
    return;
  }
  if (levelStarted && mouseCyclicEnabled && !windfox.state.crashed) {
    const dx = event.movementX || 0;
    const dy = event.movementY || 0;
    if (dx !== 0 || dy !== 0) {
      mouseStickX += dx * 0.0038;
      mouseStickY -= dy * 0.0038;
      const len = Math.hypot(mouseStickX, mouseStickY);
      if (len > 1) {
        mouseStickX /= len;
        mouseStickY /= len;
      }
    }
  }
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
const chaseUp = new THREE.Vector3(0, 1, 0);
const desiredPos = new THREE.Vector3();
const desiredTarget = new THREE.Vector3();
const desiredUp = new THREE.Vector3(0, 1, 0);
const worldUpVec = new THREE.Vector3(0, 1, 0);
const heliFwd = new THREE.Vector3(0, 0, -1);
const heliUp = new THREE.Vector3(0, 1, 0);
const heliRight = new THREE.Vector3(1, 0, 0);
const levelFwd = new THREE.Vector3(0, 0, -1);
const levelRight = new THREE.Vector3(1, 0, 0);
const armForward = new THREE.Vector3(0, 0, -1);
const armUp = new THREE.Vector3(0, 1, 0);
const armRight = new THREE.Vector3(1, 0, 0);
const camViewDir = new THREE.Vector3();
const tmpUpCross = new THREE.Vector3();
const camOffset = new THREE.Vector3();
const lookOffset = new THREE.Vector3();
const identityQuat = new THREE.Quaternion();
const camUpQuat = new THREE.Quaternion();
const chaseSlerpQuat = new THREE.Quaternion();
let aeroBlend = 0;

function updateChaseRigBasis(
  yaw,
  orientation,
  crashed,
  inChimney,
  inverted,
  turbo,
  acroActive,
  dt,
  instant
) {
  levelFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  levelRight.set(Math.cos(yaw), 0, -Math.sin(yaw));

  if (orientation && !crashed) {
    heliFwd.set(0, 0, -1).applyQuaternion(orientation).normalize();
    heliUp.set(0, 1, 0).applyQuaternion(orientation).normalize();
    heliRight.set(1, 0, 0).applyQuaternion(orientation).normalize();
  } else {
    heliFwd.copy(levelFwd);
    heliUp.copy(worldUpVec);
    heliRight.copy(levelRight);
  }

  let targetAeroBlend = 0;
  if (!inChimney && !crashed) {
    const pitchTrigger = THREE.MathUtils.clamp((Math.abs(heliFwd.y) - 0.58) / 0.28, 0, 1);
    const bankTrigger = THREE.MathUtils.clamp((0.55 - heliUp.y) / 0.4, 0, 1);
    const acroTiltTrigger =
      acroActive && (Math.abs(heliFwd.y) > 0.32 || heliUp.y < 0.82) ? 1 : 0;
    const modeTrigger = inverted ? 1 : acroTiltTrigger;
    targetAeroBlend = Math.max(pitchTrigger, bankTrigger, modeTrigger);
  }

  if (instant) {
    aeroBlend = targetAeroBlend;
  } else {
    const aeroLerp = 1 - Math.exp(-(targetAeroBlend > aeroBlend ? 5.5 : 2.6) * dt);
    aeroBlend = THREE.MathUtils.lerp(aeroBlend, targetAeroBlend, aeroLerp);
  }

  armForward.copy(levelFwd).lerp(heliFwd, aeroBlend);
  if (armForward.lengthSq() < 1e-4) {
    armForward.copy(heliFwd);
  }
  armForward.normalize();

  // Slerp up vector from worldUp toward heliUp so inverted transitions roll cleanly instead of zero-crossing
  if (worldUpVec.dot(heliUp) < -0.999) {
    camUpQuat.setFromAxisAngle(armForward, Math.PI);
  } else {
    camUpQuat.setFromUnitVectors(worldUpVec, heliUp);
  }
  chaseSlerpQuat.slerpQuaternions(identityQuat, camUpQuat, aeroBlend);
  desiredUp.copy(worldUpVec).applyQuaternion(chaseSlerpQuat).normalize();

  if (armRight.crossVectors(armForward, desiredUp).lengthSq() < 1e-5) {
    armRight.copy(levelRight).lerp(heliRight, aeroBlend);
    if (armRight.lengthSq() < 1e-4) armRight.copy(heliRight);
    armRight.normalize();
  } else {
    armRight.normalize();
  }
  armUp.crossVectors(armRight, armForward);
  if (armUp.lengthSq() < 1e-5) {
    armUp.copy(chaseUp);
  }
  armUp.normalize();
  armRight.crossVectors(armForward, armUp).normalize();
}
const cockpitCamPos = new THREE.Vector3();
const cockpitCamQuat = new THREE.Quaternion();
const leftMuzzlePos = new THREE.Vector3();
const rightMuzzlePos = new THREE.Vector3();
const ventralMuzzlePos = new THREE.Vector3();
const heliForwardVec = new THREE.Vector3();
const camAimDir = new THREE.Vector3();
const aimTargetPoint = new THREE.Vector3();
const raySamplePos = new THREE.Vector3();

const GUN_CONVERGENCE_DIST = 520;
const GUN_MAX_RANGE = 760;
const gunOriginPos = new THREE.Vector3();
const gunImpactWorldPos = new THREE.Vector3();
const gunBoreAimPoint = new THREE.Vector3();
const gunProjScreenPos = new THREE.Vector3();

// 3D ground impact projection ring showing where 30mm rounds will strike the desert floor
const gunImpactRingGeo = new THREE.RingGeometry(2.4, 3.3, 28);
gunImpactRingGeo.rotateX(-Math.PI / 2);
const gunImpactRingMat = new THREE.MeshBasicMaterial({
  color: 0xffcf5c,
  transparent: true,
  opacity: 0.78,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const gunImpactRingMesh = new THREE.Mesh(gunImpactRingGeo, gunImpactRingMat);
gunImpactRingMesh.visible = false;
gunImpactRingMesh.renderOrder = 10;
scene.add(gunImpactRingMesh);

let gunImpactDist = GUN_CONVERGENCE_DIST;
let gunImpactOnGround = false;
let gunImpactOnTarget = false;
let lastGunRangeText = '';

/**
 * Traces the fixed forward 30mm gun bore (no target auto-lock) to compute the
 * exact 3D impact point on terrain or enemy vehicles plus converged aim point.
 */
function computeGunBoreProjection() {
  windfox.getWeaponMuzzles(leftMuzzlePos, rightMuzzlePos, ventralMuzzlePos, heliForwardVec);
  gunOriginPos.copy(leftMuzzlePos).add(rightMuzzlePos).multiplyScalar(0.5);

  let terrainDist = -1;
  let prevD = 0;
  for (let d = 18; d <= GUN_MAX_RANGE; d += 18) {
    raySamplePos.copy(gunOriginPos).addScaledVector(heliForwardVec, d);
    const groundY = desert.getGroundHeight(raySamplePos.x, raySamplePos.z);
    if (raySamplePos.y <= groundY + 0.5) {
      // Refine impact point with 4 binary-search steps for smooth non-jittery ground tracking
      let lo = prevD;
      let hi = d;
      for (let k = 0; k < 4; k++) {
        const mid = (lo + hi) * 0.5;
        raySamplePos.copy(gunOriginPos).addScaledVector(heliForwardVec, mid);
        if (raySamplePos.y <= desert.getGroundHeight(raySamplePos.x, raySamplePos.z) + 0.5) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      terrainDist = hi;
      break;
    }
    prevD = d;
  }

  const maxTruckCheck = terrainDist > 0 ? terrainDist : GUN_MAX_RANGE;
  const truckDist = mission.raycastTrucks(gunOriginPos, heliForwardVec, maxTruckCheck, 5.0);

  if (truckDist > 0) {
    gunImpactDist = truckDist;
    gunImpactOnTarget = true;
    gunImpactOnGround = true;
  } else if (terrainDist > 0) {
    gunImpactDist = terrainDist;
    gunImpactOnTarget = false;
    gunImpactOnGround = true;
  } else {
    gunImpactDist = GUN_CONVERGENCE_DIST;
    gunImpactOnTarget = false;
    gunImpactOnGround = false;
  }

  gunImpactWorldPos.copy(gunOriginPos).addScaledVector(heliForwardVec, gunImpactDist);
  const convergeDist = THREE.MathUtils.clamp(gunImpactDist, 140, GUN_CONVERGENCE_DIST);
  gunBoreAimPoint.copy(gunOriginPos).addScaledVector(heliForwardVec, convergeDist);
  return gunBoreAimPoint;
}

function hideGunImpactProjection() {
  gunImpactRingMesh.visible = false;
  if (hudGunPipperEl && !hudGunPipperEl.classList.contains('is-hidden')) {
    hudGunPipperEl.classList.add('is-hidden');
  }
}

function updateGunImpactProjection() {
  if (!levelStarted || windfox.state.crashed || windfox.state.inLair) {
    hideGunImpactProjection();
    return;
  }

  computeGunBoreProjection();

  // 3D ground ring at the projected impact point when bore intersects terrain or a truck
  if (gunImpactOnGround) {
    const gy = desert.getGroundHeight(gunImpactWorldPos.x, gunImpactWorldPos.z);
    gunImpactRingMesh.position.set(
      gunImpactWorldPos.x,
      Math.max(gunImpactWorldPos.y, gy + 0.35),
      gunImpactWorldPos.z
    );
    const ringScale = THREE.MathUtils.clamp(0.7 + gunImpactDist / 260, 0.75, 2.8);
    gunImpactRingMesh.scale.setScalar(ringScale);
    gunImpactRingMat.color.setHex(gunImpactOnTarget ? 0xff4f42 : 0xffcf5c);
    gunImpactRingMat.opacity = gunImpactOnTarget ? 0.92 : 0.68;
    gunImpactRingMesh.visible = true;
  } else {
    gunImpactRingMesh.visible = false;
  }

  // 2D HUD CCIP pipper projected through the active camera
  if (hudGunPipperEl) {
    camera.updateMatrixWorld();
    gunProjScreenPos.copy(gunImpactWorldPos).project(camera);
    const inFront = gunProjScreenPos.z >= -1 && gunProjScreenPos.z <= 1;
    const sx = (gunProjScreenPos.x * 0.5 + 0.5) * viewportWidth;
    const sy = (-gunProjScreenPos.y * 0.5 + 0.5) * viewportHeight;
    const onScreen =
      inFront && sx >= 16 && sx <= viewportWidth - 16 && sy >= 16 && sy <= viewportHeight - 16;

    if (onScreen) {
      hudGunPipperEl.classList.remove('is-hidden');
      hudGunPipperEl.classList.toggle('is-on-target', gunImpactOnTarget);
      hudGunPipperEl.classList.toggle('is-airborne', !gunImpactOnGround);
      hudGunPipperEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (hudGunRangeEl) {
        const rangeText = gunImpactOnTarget
          ? `TGT ${Math.round(gunImpactDist)}M`
          : `${Math.round(gunImpactDist)}M`;
        if (rangeText !== lastGunRangeText) {
          lastGunRangeText = rangeText;
          hudGunRangeEl.textContent = rangeText;
        }
      }
    } else {
      hudGunPipperEl.classList.add('is-hidden');
    }
  }
}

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
  for (let d = 140; d <= 680; d += 20) {
    raySamplePos.copy(camera.position).addScaledVector(camAimDir, d);
    if (raySamplePos.y <= desert.getGroundHeight(raySamplePos.x, raySamplePos.z) + 1.0) {
      aimTargetPoint.copy(raySamplePos);
      return aimTargetPoint;
    }
  }
  aimTargetPoint.copy(camera.position).addScaledVector(camAimDir, 520);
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
let lastAcroCls = false;
let lastHighGCls = false;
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

function formatGLoad(gVal) {
  const g = Number.isFinite(gVal) ? THREE.MathUtils.clamp(gVal, -9.9, 99.9) : 1.0;
  const rounded = Math.round(g * 10) / 10;
  const fixed = (Object.is(rounded, -0) ? 0 : rounded).toFixed(1);
  // Pad single-digit positive values ("1.0" -> " 1.0") so all 3 7-seg cells display cleanly
  return fixed.length === 3 ? ` ${fixed}` : fixed;
}

function updateHUD() {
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
    crashReason,
    crashSpeedMps,
    flightMode = 'sas',
    gLoad = 1.0,
  } = windfox.state;

  const altFeet = Math.min(99999, Math.max(0, Math.round(position.y * 12)));
  const mph = Math.min(999, Math.round(speed * 2.236936));

  // Convert Three.js yaw (0 = -Z North) to compass degrees (0..359)
  const headingDeg = (Math.round((((-yaw * 180) / Math.PI) % 360 + 360) % 360)) % 360;

  altDisplay.setText(String(altFeet).padStart(5, '0'));
  if (altPointerEl) {
    const altRatio = Math.min(1, Math.max(0, altFeet / ALT_CEILING_FEET));
    const altNorm = Math.pow(altRatio, 0.45);
    const ptrY = Math.round((ALT_PTR_BOTTOM_Y - altNorm * (ALT_PTR_BOTTOM_Y - ALT_PTR_TOP_Y)) * 10) / 10;
    if (ptrY !== lastAltPtrY) {
      lastAltPtrY = ptrY;
      altPointerEl.style.transform = `translate3d(0, ${ptrY}px, 0)`;
    }
  }
  spdDisplay.setText(String(mph).padStart(3, '0'));
  spdUnitDisplay.setText('MPH ');
  hdgDisplay.setText(`${String(headingDeg).padStart(3, '0')}°`);
  modeDisplay.setText(crashed ? 'CRASH ' : gearSpinOut ? 'SPIN! ' : turbo ? 'TURBO ' : 'CRUISE');
  gearDisplay.setText(gearDown ? 'DOWN' : 'UP  ');
  weapDisplay.setText(weaponsOut ? 'ARMED ' : 'STOWED');
  rpmDisplay.setText(String(Math.round(rotorRpm)).padStart(3, '0'));
  cadenceDisplay.setText(discrete24fps ? '24FPS' : '60+  ');
  fltDisplay.setText(flightMode === 'acro' ? 'ACRO' : 'SAS ');
  gloadDisplay.setText(formatGLoad(gLoad));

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
  const isAcroMode = flightMode === 'acro';
  const isHighG = !crashed && (gLoad >= 3.0 || gLoad <= -0.4);
  if (isAcroMode !== lastAcroCls) {
    lastAcroCls = isAcroMode;
    hudEl.classList.toggle('acro-mode', isAcroMode);
  }
  if (isHighG !== lastHighGCls) {
    lastHighGCls = isHighG;
    hudEl.classList.toggle('high-g', isHighG);
  }
  if (mouseCyclicEnabled !== lastMouseCyclicCls) {
    lastMouseCyclicCls = mouseCyclicEnabled;
    hudEl.classList.toggle('mouse-cyclic', mouseCyclicEnabled);
  }
  if (reticleStickEl) {
    const stickTransform = mouseCyclicEnabled
      ? `translate3d(${(mouseStickX * 26).toFixed(1)}px, ${(-mouseStickY * 26).toFixed(1)}px, 0)`
      : 'translate3d(0px, 0px, 0)';
    if (stickTransform !== lastReticleStickTransform) {
      lastReticleStickTransform = stickTransform;
      reticleStickEl.style.transform = stickTransform;
    }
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
  const isFreeFlight = hudMission.mode === 'freeflight';
  const missionTitleText = isFreeFlight ? 'CANYON RECON' : "JENSEN'S MISTAKE";
  const trucksTotalText = isFreeFlight ? 'RECON' : '/ 15';
  if (hudMissionTitleEl && hudMissionTitleEl.textContent !== missionTitleText) {
    hudMissionTitleEl.textContent = missionTitleText;
  }
  if (hudTrucksTotalEl && hudTrucksTotalEl.textContent !== trucksTotalText) {
    hudTrucksTotalEl.textContent = trucksTotalText;
  }
  trucksRemDisplay.setText(
    isFreeFlight ? '--' : String(hudMission.remainingTrucks).padStart(2, '0')
  );
  missionStatusDisplay.setText(
    crashed
      ? 'MAYDAY '
      : !emerged
        ? 'IN LAIR'
        : isFreeFlight
          ? 'RECON  '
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
    const showKillToast = !crashed && hudMission.killMessageTimer > 0 && !hudMission.complete;
    const showHammerheadToast = !crashed && Boolean(windfox.state.hammerhead) && !hudMission.complete;
    const showToast = showKillToast || showHammerheadToast;
    const toastText = showKillToast
      ? hudMission.killMessage
      : showHammerheadToast
        ? windfox.state.hammerheadDir > 0
          ? 'HAMMERHEAD LEFT'
          : 'HAMMERHEAD RIGHT'
        : '';
    if (showToast !== lastToastVisible) {
      lastToastVisible = showToast;
      hudToastEl.classList.toggle('is-hidden', !showToast);
      if (!showToast) {
        cancelToastTypewriter();
        lastToastText = '';
      }
    }
    if (showToast && toastText !== lastToastText) {
      lastToastText = toastText;
      typewriteToast(hudToastEl, toastText);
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

let rafId = null;
let audioCleanedUp = false;

function animate(now) {
  if (audioCleanedUp) return;
  rafId = requestAnimationFrame(animate);

  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (!levelStarted) {
    menuGrid.update(dt);
    menuShowcase.update(dt);

    if (loadingActive) {
      loadingElapsed += dt;
      stepLazyLoad(loadingElapsed);

      const timeProgress = Math.min(1, loadingElapsed / LOADING_DURATION_SEC);
      const displayProgress = worldReady ? timeProgress : Math.min(timeProgress, 0.96);
      const isComplete = timeProgress >= 1 && worldReady;

      let statusText = 'INITIALIZING AIRWOLF...';
      if (isComplete) {
        statusText = 'SYSTEMS ONLINE';
      } else if (lazyStage >= 3) {
        statusText = 'COMPILING FLIGHT SHADERS...';
      } else if (lazyStage >= 2) {
        statusText = 'ARMING WEAPONS & RADAR...';
      } else if (lazyStage >= 1) {
        statusText = 'LOADING TERRAIN & LAIR...';
      }

      if (isComplete && !loadingReady) {
        loadingReady = true;
      }
      setLoadingVisuals(isComplete ? 1 : displayProgress, statusText, loadingReady);
      return;
    }

    const introAnimating = menuGrid.isAnimatingIntro();
    const modelReady = Boolean(windfox && windfox.state.modelLoaded);
    const lairReady = Boolean(desert && desert.lair.loaded);
    const assetsReady = modelReady && lairReady && Boolean(mission);
    if (!introAnimating && assetsReady && !shadersCompiled) {
      shadersCompiled = true;
      renderer.compile(scene, camera);
      needsStaticRender = true;
    }
    const fullyOnline = assetsReady && shadersCompiled;
    const loadPct = fullyOnline ? '100%' : modelReady || lairReady ? '65%' : '35%';
    if (levelLoadBarEl && loadPct !== lastLoadPctStr) {
      lastLoadPctStr = loadPct;
      levelLoadBarEl.style.width = loadPct;
    }
    if (levelPromptEl) {
      const promptText = fullyOnline ? 'SYSTEMS ONLINE' : 'LOADING...';
      if (levelPromptEl.textContent !== promptText) {
        levelPromptEl.textContent = promptText;
        levelPromptEl.classList.toggle('is-ready', fullyOnline);
      }
    }
    if (!introAnimating && needsStaticRender && desert && windfox && mission) {
      needsStaticRender = false;
      desert.update(windfox.state.position, 0);
      camera.lookAt(chaseTarget);
      updateHUD();
      renderer.render(scene, camera);
    }
    return;
  }

  if (gamePaused) {
    return;
  }

  if (levelIntroActive) {
    levelIntroElapsed += dt;
    const t = Math.min(1, levelIntroElapsed / LEVEL_INTRO_DURATION_SEC);

    windfox.update(dt, INTRO_IDLE_INPUT, desert.getGroundHeight, desert.lair);
    cockpitAudio.update(dt, windfox.state, INTRO_IDLE_INPUT);
    updateLevelIntroCamera(t);
    desert.update(camera.position, dt);
    updateLairLighting(camera.position, false, dt);
    renderer.render(scene, camera);

    if (levelIntroElapsed >= LEVEL_INTRO_DURATION_SEC) {
      // Capture final aerial vista frame right after render for a true 850ms optical crossfade dissolve
      triggerMissionDissolve();
      endLevelIntro({ restoreHeloView: true });
    }
    return;
  }

  const input = readInput(dt);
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
  }
  if (windfox.state.crashed || windfox.state.gearSpinOut) {
    const bursts = windfox.state.smokeBurstPositions;
    for (let i = 0; i < bursts.length; i++) {
      mission.spawnWreckSmoke(bursts[i]);
    }
  }

  // Fire weapons: 30mm chain guns follow true fixed bore (no auto-lock); missiles use target lock
  const isFiringCannon = !windfox.state.crashed && input.fireCannon && !mission.isGunOverheated();
  if (!isFiringCannon) {
    mission.syncCannonTriggerReleased();
  }
  const canCannon = isFiringCannon && mission.canFireCannon();
  cockpitAudio.setCannonFiring(isFiringCannon, canCannon);
  if (!windfox.state.crashed && (canCannon || input.fireMissile)) {
    const gunAimPt = computeGunBoreProjection();
    if (canCannon) {
      mission.fireCannon(leftMuzzlePos, rightMuzzlePos, gunAimPt);
    }
    if (input.fireMissile) {
      const locked = mission.getLockedTruck();
      const missileAimPt = computeCrosshairAimPoint(locked);
      mission.fireMissile(ventralMuzzlePos, missileAimPt, locked, heliForwardVec);
    }
  }

  mission.update(dt, windfox.state, camera, windfox.applyDamage, windfox.getWeaponMuzzles);
  desert.update(windfox.state.position, dt);
  updateLairLighting(windfox.state.position, windfox.state.inLair, dt);
  const emerged = Boolean(windfox.state.hasExitedLair);
  tacticalRadar.update(
    dt,
    windfox.state,
    emerged ? mission.getRadarContacts() : EMPTY_CONTACTS,
    undefined,
    emerged
  );

  // Update camera (First-Person Cockpit vs Gimbal-Free 360° External Chase/Orbit)
  const {
    position,
    yaw,
    turbo,
    speed,
    orientation,
    inverted = false,
    acroActive = false,
    gLoad = 1.0,
  } = windfox.state;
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

    if ((turbo && speed > 45) || windfox.state.gearSpinOut || mission.state.cameraShake > 0.005) {
      const turboShake = turbo && speed > 45 ? Math.min(0.012, (speed - 45) * 0.00014) : 0;
      const spinShake = windfox.state.gearSpinOut ? 0.028 : 0;
      const shake = turboShake + spinShake + mission.state.cameraShake * 0.25;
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
    const spinOrCrashed = Boolean(windfox.state.crashed || windfox.state.gearSpinOut);
    const gPullback = spinOrCrashed
      ? 0
      : THREE.MathUtils.clamp((gLoad - 1.2) * 0.85, 0, 2.8);
    const rawDist = spinOrCrashed
      ? Math.min(28, orbitDistance + 6)
      : (turbo ? orbitDistance + 4 : orbitDistance) + gPullback;
    const dist = inChimney ? Math.min(rawDist, spinOrCrashed ? 14.0 : 12.0) : rawDist;
    const camBaseYaw = windfox.state.crashed ? crashCamYaw : yaw;

    updateChaseRigBasis(
      camBaseYaw,
      orientation,
      spinOrCrashed,
      inChimney,
      inverted,
      turbo,
      acroActive,
      dt,
      false
    );

    const cosOY = Math.cos(orbitYaw);
    const sinOY = Math.sin(orbitYaw);
    const cosOP = Math.cos(orbitPitch);
    const sinOP = Math.sin(orbitPitch);

    camOffset
      .copy(armForward)
      .multiplyScalar(-cosOY * cosOP * dist)
      .addScaledVector(armRight, sinOY * cosOP * dist)
      .addScaledVector(armUp, sinOP * dist);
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
    if (spinOrCrashed) {
      desiredTarget.copy(position);
    } else {
      const orbitDeviation = Math.hypot(orbitYaw, orbitPitch - DEFAULT_ORBIT_PITCH);
      const orbitBlend = Math.min(1, orbitDeviation * 2.5);
      const leadScale = inChimney ? 0.35 : 1.0;
      const lookLead = 14 * (1 - orbitBlend) * leadScale;
      const lookHeight = THREE.MathUtils.lerp(1.8, 0.8, orbitBlend);

      lookOffset
        .copy(armForward)
        .multiplyScalar(lookLead)
        .addScaledVector(armUp, lookHeight);
      desiredTarget.copy(position).add(lookOffset);
    }

    const posSmoothing = 1 - Math.exp(-4.8 * dt);
    const lookSmoothing = 1 - Math.exp(-6.5 * dt);
    const upSmoothing = 1 - Math.exp(-6.0 * dt);
    chasePos.lerp(desiredPos, posSmoothing);
    chaseTarget.lerp(desiredTarget, lookSmoothing);
    chaseUp.lerp(armUp, upSmoothing);
    if (chaseUp.lengthSq() < 1e-4) {
      chaseUp.copy(armUp);
    }
    chaseUp.normalize();

    // Subtle high-speed airframe vibration + explosion shockwave shake
    const turboShake = turbo && speed > 45 ? Math.min(0.18, (speed - 45) * 0.002) : 0;
    const spinShake = windfox.state.gearSpinOut ? 0.32 : 0;
    const totalShake = turboShake + spinShake + mission.state.cameraShake;
    if (totalShake > 0.005) {
      camera.position.set(
        chasePos.x + (Math.random() - 0.5) * totalShake,
        chasePos.y + (Math.random() - 0.5) * totalShake,
        chasePos.z + (Math.random() - 0.5) * totalShake
      );
    } else {
      camera.position.copy(chasePos);
    }

    // Guard against view vector becoming collinear with chaseUp at steep vertical pitch
    camViewDir.subVectors(chaseTarget, camera.position);
    const viewLenSq = camViewDir.lengthSq();
    if (viewLenSq > 1e-6) {
      camViewDir.divideScalar(Math.sqrt(viewLenSq));
      if (Math.abs(camViewDir.dot(chaseUp)) > 0.995) {
        tmpUpCross.crossVectors(armRight, camViewDir);
        if (tmpUpCross.lengthSq() > 1e-6) {
          chaseUp.copy(tmpUpCross).normalize();
        }
      }
    }
    camera.up.copy(chaseUp);
    camera.lookAt(chaseTarget);
  }

  // Dynamic FOV scaling with true 3D airspeed, Turbo Mach mode, and high-G maneuvers
  const baseFov = viewMode === 'cockpit' ? 66 : 60;
  const speedExtra = speed > 60 ? Math.min(1, (speed - 60) / 75) : 0;
  const gFovKick = windfox.state.crashed ? 0 : THREE.MathUtils.clamp((gLoad - 1.5) * 0.7, 0, 2.5);
  const targetFov =
    viewMode === 'cockpit'
      ? Math.min(80, baseFov + speedExtra * 8 + (turbo ? 5 : 0))
      : Math.min(80, baseFov + speedExtra * 14 + (turbo ? 6 : 0) + gFovKick);
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }

  updateHUD();
  updateGunImpactProjection();
  attitudeHud.update(windfox.state, viewMode);
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  camera.aspect = viewportWidth / viewportHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(viewportWidth, viewportHeight);
  menuGrid.resize(viewportWidth, viewportHeight);
  menuShowcase.resize(viewportWidth, viewportHeight);
  attitudeHud.resize(viewportWidth, viewportHeight);
  needsStaticRender = true;
});

function cleanupAudioOnUnload() {
  if (audioCleanedUp) return;
  audioCleanedUp = true;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  try {
    menuShowcase.dispose();
  } catch {
    // Ignore teardown errors
  }
  try {
    menuMusic.stop(0);
  } catch {
    // Ignore teardown errors
  }
  try {
    cockpitAudio.dispose();
  } catch {
    // Ignore teardown errors
  }
}

window.addEventListener('beforeunload', cleanupAudioOnUnload);
window.addEventListener('pagehide', cleanupAudioOnUnload);

rafId = requestAnimationFrame(animate);
