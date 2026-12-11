import * as THREE from 'three';
import { ASSETS } from './core/constants.js';
import { GameStateMachine, ScreenState } from './core/stateMachine.js';
import { InputManager, IDLE_FLIGHT_INPUT } from './core/input.js';
import { CameraController } from './core/cameraController.js';
import { AirwolfAudio } from './audio/AirwolfAudio.js';
import { MenuMusic } from './audio/MenuMusic.js';
import { HudController } from './ui/hudController.js';
import { MenuController, toggleFullscreen } from './menu/menuController.js';
import { MISSIONS, getNextPlayableMissionIndex } from './missions/levels/index.js';

const canvas = document.getElementById('game-canvas');
const stateMachine = new GameStateMachine(ScreenState.AUTH);

// WebGL Renderer, Scene & Camera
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
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, viewportWidth / viewportHeight, 0.5, 7200);

// Procedural PMREM environment maps (Desert Sunset & Airwolf Lair)
function createEnvironments(sunDirection) {
  const pmrem = new THREE.PMREMGenerator(renderer);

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
  const sunSpotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 2.3, 0.95) });
  const sunSpot = new THREE.Mesh(sunSpotGeo, sunSpotMat);
  sunSpot.position.copy(sunDirection).multiplyScalar(18);
  sunsetScene.add(sunSpot);

  const sunsetRT = pmrem.fromScene(sunsetScene, 0.04);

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

  const lairSpotGeo = new THREE.SphereGeometry(3.2, 16, 12);
  const lairSpotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.2, 6.8, 7.6) });
  const lairSpot = new THREE.Mesh(lairSpotGeo, lairSpotMat);
  lairSpot.position.set(0, 18, 0);
  lairScene.add(lairSpot);

  const floorBounceGeo = new THREE.SphereGeometry(3.8, 12, 10);
  const floorBounceMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.65, 0.48, 0.3) });
  const floorBounce = new THREE.Mesh(floorBounceGeo, floorBounceMat);
  floorBounce.position.set(0, -18, 0);
  lairScene.add(floorBounce);

  const lairRT = pmrem.fromScene(lairScene, 0.04);

  const alpineScene = new THREE.Scene();
  const alpineCanvas = document.createElement('canvas');
  alpineCanvas.width = 16;
  alpineCanvas.height = 128;
  const aCtx = alpineCanvas.getContext('2d');
  const aGrad = aCtx.createLinearGradient(0, 0, 0, alpineCanvas.height);
  aGrad.addColorStop(0.0, '#143264');
  aGrad.addColorStop(0.4, '#3a6796');
  aGrad.addColorStop(0.55, '#f2a858');
  aGrad.addColorStop(0.7, '#344c32');
  aGrad.addColorStop(1.0, '#1a271c');
  aCtx.fillStyle = aGrad;
  aCtx.fillRect(0, 0, alpineCanvas.width, alpineCanvas.height);

  const alpineTex = new THREE.CanvasTexture(alpineCanvas);
  alpineTex.colorSpace = THREE.SRGBColorSpace;
  const alpineMat = new THREE.MeshBasicMaterial({ map: alpineTex, side: THREE.BackSide });
  alpineScene.add(new THREE.Mesh(skyGeo, alpineMat));

  const alpineSpotGeo = new THREE.SphereGeometry(2.6, 16, 12);
  const alpineSpotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.5, 1.15) });
  const alpineSpot = new THREE.Mesh(alpineSpotGeo, alpineSpotMat);
  alpineSpot.position.copy(sunDirection).multiplyScalar(18);
  alpineScene.add(alpineSpot);

  const alpineRT = pmrem.fromScene(alpineScene, 0.04);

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
  alpineMat.dispose();
  alpineTex.dispose();
  alpineSpotGeo.dispose();
  alpineSpotMat.dispose();
  pmrem.dispose();

  return {
    sunsetRT,
    lairRT,
    alpineRT,
    sunsetEnvTex: sunsetRT.texture,
    lairEnvTex: lairRT.texture,
    alpineEnvTex: alpineRT.texture,
  };
}

// Lazy-loaded 3D world, lights, Airwolf vehicle, and mission manager
let envResources = null;
let hemiLight = null;
let sunLight = null;
let rimLight = null;
let world = null;
let activeMapId = 'desert';
let launchSeq = 0;
let airwolf = null;
let mission = null;

// Dynamic Lair cavern-to-sunset/alpine lighting transition
const SUNSET_HEMI_SKY = new THREE.Color(0xffb884);
const SUNSET_HEMI_GND = new THREE.Color(0x3a1c2d);
const LAIR_HEMI_SKY = new THREE.Color(0x1e4478);
const LAIR_HEMI_GND = new THREE.Color(0x020408);
const SUNSET_FOG_COLOR = new THREE.Color(0x9a463d);
const LAIR_FOG_COLOR = new THREE.Color(0x040914);
const SUNSET_FOG_DENSITY = 0.00132;
const LAIR_FOG_DENSITY = 0.0115;
const _outHemiSky = new THREE.Color();
const _outHemiGnd = new THREE.Color();
const _outFogColor = new THREE.Color();
let lairLightClock = 0;

function updateLairLighting(pos, inLair, dt) {
  if (!world || !hemiLight || !sunLight || !rimLight || !envResources) return;
  lairLightClock += dt;

  let lairDepth = 0;
  if (inLair) {
    const heightT = THREE.MathUtils.clamp((pos.y - 18) / 32, 0, 1);
    lairDepth = 1 - heightT * heightT * (3 - 2 * heightT);
  }

  const lighting = world.lighting;
  if (lighting) {
    _outHemiSky.setHex(lighting.hemiSky);
    _outHemiGnd.setHex(lighting.hemiGround);
    _outFogColor.setHex(lighting.fogColor);
  } else {
    _outHemiSky.copy(SUNSET_HEMI_SKY);
    _outHemiGnd.copy(SUNSET_HEMI_GND);
    _outFogColor.copy(SUNSET_FOG_COLOR);
  }
  const baseFogDensity = lighting ? lighting.fogDensity : SUNSET_FOG_DENSITY;
  const baseSunInt = lighting ? lighting.sunIntensity : 2.65;
  const baseRimInt = lighting ? lighting.rimIntensity : 0.88;

  hemiLight.intensity = THREE.MathUtils.lerp(0.95, 0.06, lairDepth);
  hemiLight.color.copy(_outHemiSky).lerp(LAIR_HEMI_SKY, lairDepth);
  hemiLight.groundColor.copy(_outHemiGnd).lerp(LAIR_HEMI_GND, lairDepth);
  sunLight.intensity = THREE.MathUtils.lerp(baseSunInt, 0.0, lairDepth);
  rimLight.intensity = THREE.MathUtils.lerp(baseRimInt, 0.0, lairDepth);

  if (scene.fog) {
    scene.fog.color.copy(_outFogColor).lerp(LAIR_FOG_COLOR, lairDepth);
    scene.fog.density = THREE.MathUtils.lerp(baseFogDensity, LAIR_FOG_DENSITY, lairDepth);
  }
  world.setAerialFogMix(1 - lairDepth);

  const useLairEnv = lairDepth > 0.45;
  const outdoorEnv =
    world.mapId === 'lake' ? envResources.alpineEnvTex : envResources.sunsetEnvTex;
  const targetEnv = useLairEnv ? envResources.lairEnvTex : outdoorEnv;
  if (scene.environment !== targetEnv) {
    scene.environment = targetEnv;
  }
  scene.environmentIntensity = useLairEnv
    ? THREE.MathUtils.lerp(0.45, 0.88, (lairDepth - 0.45) / 0.55)
    : THREE.MathUtils.lerp(1.0, 0.45, lairDepth / 0.45);

  world.lair.setLightingBlend(lairDepth, lairLightClock);
}

// Audio subsystems
const airwolfAudio = new AirwolfAudio();
const menuMusic = new MenuMusic({
  src: ASSETS.AIRWOLF_THEME,
  volume: 0.52,
  ignoreGesture: (event) => {
    if (event.type === 'keydown' && event.code === 'KeyM') return true;
    const audioBtn = menuController?.optAudioBtnEl;
    return Boolean(audioBtn && event.target && audioBtn.contains(event.target));
  },
  onStateChange: () => menuController?.syncOptionButtons(),
});

// Camera & HUD controllers
const cameraController = new CameraController({
  camera,
  scene,
  gunPipperEl: document.getElementById('hud-gun-pipper'),
  gunRangeEl: document.getElementById('hud-gun-range'),
});

const hud = new HudController({
  onTypeChar: (ch, vol) => airwolfAudio.playTypingChar(ch, vol),
  callbacks: {
    onResume: () => setGamePaused(false),
    onToggleGamepadLayout: () => inputManager.gamepad.toggleLayout(),
    onToggleFullscreen: () => toggleFullscreen(),
    onOpenMenu: () => openMissionMenu(),
    onLaunchNextMission: () => launchNextMission(),
    onRelaunchFromLair: () => relaunchFromLair(),
  },
});
hud.resize(viewportWidth, viewportHeight);

let needsStaticRender = true;
let prevHeloLanded = true;
let prevHeloHull = 100;
let rafId = null;
let disposed = false;

function syncHudFrame() {
  if (!airwolf || !mission) return;
  hud.update({
    airwolfState: airwolf.state,
    mission,
    camera,
    viewportWidth,
    viewportHeight,
    viewMode: cameraController.viewMode,
    mouseCyclicEnabled: inputManager.mouseCyclicEnabled,
    mouseStickX: inputManager.mouseStickX,
    mouseStickY: inputManager.mouseStickY,
  });
}

// 4-stage lazy-loader executed during the 4s rotating-helicopter loading screen
async function handleLoadStage(stage) {
  if (stage === 0) {
    const { createDesertWorld, SUN_DIRECTION } = await import('./world/terrain.js');
    envResources = createEnvironments(SUN_DIRECTION);
    scene.environment = envResources.lairEnvTex;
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

    world = createDesertWorld(scene);
    return true;
  }

  if (stage === 1) {
    const { createAirwolf } = await import('./vehicle/airwolf.js');
    airwolf = createAirwolf();
    scene.add(airwolf.group);
    scene.add(airwolf.debrisGroup);
    scene.add(airwolf.groundEffectsGroup);
    return true;
  }

  if (stage === 2) {
    const { createMissionManager } = await import('./missions/missionManager.js');
    mission = createMissionManager(
      scene,
      (x, z) => (world ? world.getGroundHeight(x, z) : 0),
      airwolfAudio
    );
    return true;
  }

  if (stage === 3) {
    if (!airwolf || !airwolf.state.modelLoaded || !world || !world.lair.loaded) {
      return false;
    }
    renderer.compile(scene, camera);
    world.update(0, airwolf.state.position);
    updateLairLighting(airwolf.state.position, airwolf.state.inLair, 0);
    camera.lookAt(cameraController.chaseTarget);
    syncHudFrame();
    renderer.render(scene, camera);
    needsStaticRender = false;
    return true;
  }

  return false;
}

let inputManager = null;

// Menu & Pre-Flight Controller
const menuController = new MenuController({
  stateMachine,
  airwolfAudio,
  menuMusic,
  gameCanvas: canvas,
  onAuthenticated: () => {
    airwolfAudio.prefetch();
  },
  onLoadStage: handleLoadStage,
  onLaunchMission: (missionMeta) => startMissionSortie(missionMeta),
  onSyncFullscreen: (supported, active) => hud.syncFullscreenButton(supported, active),
  onToggleGamepadLayout: () => inputManager?.gamepad.toggleLayout(),
  getGamepadLayout: () => (inputManager ? inputManager.gamepad.layout : 'pilot'),
});

async function ensureWorldForMission(missionMeta) {
  const targetMap = (missionMeta && missionMeta.map) || 'desert';
  if (world && activeMapId === targetMap) return;

  const factory =
    targetMap === 'lake'
      ? (await import('./world/lakeWorld.js')).createLakeWorld
      : (await import('./world/terrain.js')).createDesertWorld;

  if (world) {
    world.dispose();
  }
  world = factory(scene);
  activeMapId = targetMap;

  if (airwolf && airwolf.state.modelLoaded) {
    const sp = world.spawn;
    const spPos = sp && sp.position ? { x: sp.position[0], y: sp.position[1], z: sp.position[2] } : airwolf.state.position;
    updateLairLighting(spPos, Boolean(sp ? sp.inLair : true), 0);
    world.update(0, spPos);
    renderer.compile(scene, camera);
  }
}

// Session transitions
function startLevelIntro(missionMeta) {
  menuController.cancelDissolve();
  stateMachine.transition(ScreenState.MISSION_INTRO);
  cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });
  hud.showMissionIntro(missionMeta);
  cameraController.startIntro(world?.intro || null);
}

function endLevelIntro({ restoreHeloView = true } = {}) {
  if (!stateMachine.isMissionIntro) return;
  hud.hideMissionIntro();
  if (restoreHeloView && airwolf && world) {
    stateMachine.transition(ScreenState.PLAYING);
    inputManager.clear();
    cameraController.resetOrbit();
    cameraController.resetChaseState();
    cameraController.setViewMode(menuController.preferredStartView, {
      airwolf,
      world,
      audio: airwolfAudio,
    });
    cameraController.snapDefaultFov();
    updateLairLighting(airwolf.state.position, airwolf.state.inLair, 0);
    world.update(0, airwolf.state.position);
    syncHudFrame();
  }
}

async function startMissionSortie(missionMeta) {
  if (!airwolf || !mission || !world) return;
  const seq = ++launchSeq;
  inputManager.clear();
  hud.setPausedOverlay(false);
  hud.cancelToastTypewriter();
  hud.resetOverlayCache();

  await ensureWorldForMission(missionMeta);
  if (seq !== launchSeq || disposed) return;

  const spawn = world.spawn || null;
  airwolf.resetToLair(spawn);
  mission.reset(missionMeta.mode);
  prevHeloLanded = true;
  prevHeloHull = airwolf.state.hull;

  cameraController.resetOrbit();
  cameraController.resetChaseState(spawn);
  cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });

  airwolfAudio.unlock();
  airwolfAudio.setFlightActive(true);
  startLevelIntro(missionMeta);
}

function relaunchFromLair() {
  if (!airwolf || !mission || !world) return;
  const selected = menuController.getSelectedMission();
  startMissionSortie(selected && selected.playable ? selected : MISSIONS[0]);
}

function launchNextMission() {
  if (!mission || !airwolf) return;
  const nextIdx = getNextPlayableMissionIndex(mission.state.mode);
  if (nextIdx < 0) {
    openMissionMenu();
    return;
  }
  menuController.setSelectedMissionIndex(nextIdx);
  startMissionSortie(MISSIONS[nextIdx]);
}

function setGamePaused(paused) {
  const next = Boolean(paused) && stateMachine.isInSession;
  if (next === stateMachine.isPaused) return;

  if (next) {
    if (stateMachine.isMissionIntro) {
      endLevelIntro({ restoreHeloView: true });
    }
    stateMachine.transition(ScreenState.PAUSED);
    inputManager.clear();
    airwolfAudio.setCannonFiring(false);
    airwolfAudio.setFlightActive(false);
    airwolfAudio.suspend();
    menuController.syncOptionButtons();
    hud.setPausedOverlay(true);
  } else {
    stateMachine.transition(ScreenState.PLAYING);
    hud.setPausedOverlay(false);
    airwolfAudio.setFlightActive(true);
    if (!airwolfAudio.muted) {
      airwolfAudio.resume();
    }
  }
}

function openMissionMenu() {
  if (stateMachine.isMissionIntro) {
    endLevelIntro({ restoreHeloView: false });
  }
  hud.setPausedOverlay(false);
  hud.cancelToastTypewriter();
  hud.resetOverlayCache();
  inputManager.clear();
  needsStaticRender = true;

  if (cameraController.viewMode === 'cockpit') {
    cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });
  }
  airwolfAudio.setCannonFiring(false);
  airwolfAudio.setFlightActive(false);

  if (airwolf && mission && world) {
    cameraController.resetOrbit();
    const spawn = world.spawn || null;
    airwolf.resetToLair(spawn);
    const cur = menuController.getSelectedMission();
    mission.reset(cur && cur.playable ? cur.mode : 'level1');
    cameraController.resetChaseState(spawn);
    hud.updateAttitude(0, airwolf.state, cameraController.viewMode);
  }
  cameraController.hideGunImpactProjection();
  menuController.open(viewportWidth, viewportHeight);
}

// Input Manager (Keyboard, Mouse-Cyclic, Orbit, PS5 DualSense)
inputManager = new InputManager({
  canvas,
  stateMachine,
  uiIgnoreElements: hud.getInteractiveIgnoreElements(),
  callbacks: {
    onMenuKeyDown: (event) => menuController.handleKeyDown(event),
    onTogglePause: () => setGamePaused(!stateMachine.isPaused),
    onOpenMenu: () => openMissionMenu(),
    onAudioUnlock: () => airwolfAudio.unlock(),
    onMouseCyclicChange: (enabled) => hud.setMouseCyclicClass(enabled),
    onToggleMute: () => {
      airwolfAudio.unlock();
      airwolfAudio.toggleMute();
      menuMusic.setMuted(airwolfAudio.muted);
      menuController.syncOptionButtons();
    },
    onToggleControls: () => hud.toggleControlsVisible(),
    onToggleViewMode: () => cameraController.toggleViewMode({ airwolf, world, audio: airwolfAudio }),
    onSetViewMode: (mode) => cameraController.setViewMode(mode, { airwolf, world, audio: airwolfAudio }),
    onResetCamera: () => cameraController.resetOrbit(),
    onWheelOrbit: (dx, dy, altKey) => cameraController.applyWheelOrbit(dx, dy, altKey),
    onPointerDragOrbit: (dx, dy) => cameraController.applyPointerDragOrbit(dx, dy),
    onGamepadCameraPitch: (pitch, dt) => cameraController.applyGamepadCameraPitch(pitch, dt),
    isCrashed: () => Boolean((airwolf && airwolf.state.crashed) || (mission && mission.state.failed)),
    onEndScreenAction: () => {
      if (!airwolf || !mission) return;
      if (airwolf.state.crashed || mission.state.failed) {
        relaunchFromLair();
      } else if (mission.state.complete) {
        openMissionMenu();
      }
    },
    onNextMissionShortcut: () => {
      if (mission && airwolf && mission.state.complete && !mission.state.failed && !airwolf.state.crashed) {
        if (getNextPlayableMissionIndex(mission.state.mode) >= 0) {
          launchNextMission();
        }
      }
    },
    onGamepadConnectionChange: ({ connected, name }) => {
      const label = name || 'CONTROLLER';
      const layoutLabel =
        inputManager.gamepad.layout === 'arcade' ? 'ARCADE' : 'PILOT (MODE 2)';
      hud.showGamepadBanner(
        connected ? `${label} CONNECTED · ${layoutLabel}` : `${label} DISCONNECTED`,
        connected
      );
      hud.syncGamepadLayout(inputManager.gamepad.layout);
      hud.setControlsLegendMode(connected ? 'ps' : 'kb');
    },
    onGamepadLayoutChange: (layout) => {
      hud.syncGamepadLayout(layout);
      menuController.syncOptionButtons();
      hud.showGamepadBanner(
        layout === 'arcade'
          ? 'GAMEPAD: ARCADE · L-STICK FLY/TURN · R-STICK ALT/ROLL'
          : 'GAMEPAD: PILOT (MODE 2) · L-STICK ALT/YAW · R-STICK FLY/ROLL',
        true
      );
    },
  },
});

// Sync initial saved gamepad layout across HUD and Mission Console
hud.syncGamepadLayout(inputManager.gamepad.layout);
menuController.syncOptionButtons();

// Main requestAnimationFrame loop
let lastTime = performance.now();

function animate(now) {
  if (disposed) return;
  rafId = requestAnimationFrame(animate);

  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  // Poll Gamepad API fresh inside rAF (required by Chromium)
  const gpState = inputManager.pollGamepad();

  if (!stateMachine.isInSession) {
    menuController.handleGamepadInput(gpState);
    const modelReady = Boolean(airwolf && airwolf.state.modelLoaded);
    const lairReady = Boolean(world && world.lair.loaded);
    const assetsReady = modelReady && lairReady && Boolean(mission);

    const { inLoading, introAnimating } = menuController.update(dt, {
      assetsReady,
      modelOrLairReady: modelReady || lairReady,
    });
    if (inLoading) return;

    if (!introAnimating && needsStaticRender && world && airwolf && mission) {
      needsStaticRender = false;
      world.update(0, airwolf.state.position);
      camera.lookAt(cameraController.chaseTarget);
      syncHudFrame();
      renderer.render(scene, camera);
    }
    return;
  }

  if (gpState.connected && gpState.pausePressed) {
    setGamePaused(!stateMachine.isPaused);
    return;
  }

  if (stateMachine.isPaused) {
    if (gpState.connected) {
      if (gpState.menuBack || gpState.menuConfirm) {
        setGamePaused(false);
      } else if (gpState.menuSecondary) {
        openMissionMenu();
      } else if (gpState.menuTertiary) {
        inputManager.gamepad.toggleLayout();
      }
    }
    return;
  }

  if (stateMachine.isMissionIntro) {
    cameraController.introElapsed += dt;
    const t = Math.min(1, cameraController.introElapsed / cameraController.introDuration);

    airwolf.update(dt, IDLE_FLIGHT_INPUT, world.getGroundHeight, world.lair);
    airwolfAudio.update(dt, airwolf.state, IDLE_FLIGHT_INPUT);
    cameraController.updateIntroCamera(t);
    world.update(dt, camera.position);
    updateLairLighting(camera.position, false, dt);
    renderer.render(scene, camera);

    if (cameraController.introElapsed >= cameraController.introDuration) {
      menuController.triggerDissolve();
      endLevelIntro({ restoreHeloView: true });
    }
    return;
  }

  // DualSense shortcuts on crash / fail / mission complete overlays
  if (gpState.connected) {
    if ((airwolf.state.crashed || mission.state.failed) && gpState.menuConfirm) {
      relaunchFromLair();
      return;
    }
    if (mission.state.complete && !mission.state.failed && !airwolf.state.crashed) {
      if (gpState.menuConfirm && getNextPlayableMissionIndex(mission.state.mode) >= 0) {
        launchNextMission();
        return;
      }
      if (gpState.menuBack) {
        openMissionMenu();
        return;
      }
    }
  }

  // Active flight simulation
  const input = inputManager.readFlightInput(dt, airwolf.state.flightMode, gpState);
  airwolf.update(dt, input, world.getGroundHeight, world.lair);
  airwolfAudio.update(dt, airwolf.state, input);

  // Crash, scrape, touchdown & turbo feedback
  if (airwolf.state.crashJustHappened) {
    cameraController.setCrashCamYaw(airwolf.state.yaw);
    cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });
    mission.spawnCrashExplosion(airwolf.state.position);
    airwolfAudio.playExplosion(0);
    inputManager.gamepad.rumbleExplosion();
  }
  if (airwolf.state.secondaryBlast) {
    mission.spawnCollisionSparks(airwolf.state.position, 1.0);
    airwolfAudio.playExplosion(120);
    inputManager.gamepad.rumbleImpact(0.85);
  }
  if (airwolf.state.scrapeIntensity > 0) {
    mission.spawnCollisionSparks(airwolf.state.scrapePoint, airwolf.state.scrapeIntensity);
    airwolfAudio.playImpactScrape(airwolf.state.scrapeIntensity);
    inputManager.gamepad.rumbleImpact(airwolf.state.scrapeIntensity);
  }
  if (!airwolf.state.crashed) {
    if (!prevHeloLanded && airwolf.state.landed) {
      inputManager.gamepad.rumbleTouchdown(0.55);
    }
    if (airwolf.state.turbo) {
      inputManager.gamepad.rumbleTurbo(Math.min(1, airwolf.state.speed / 120));
    }
  }
  prevHeloLanded = Boolean(airwolf.state.landed);

  const smokeBursts = airwolf.state.smokeBurstPositions;
  for (let i = 0; i < smokeBursts.length; i++) {
    mission.spawnWreckSmoke(smokeBursts[i]);
  }

  // Weapons: 30mm fixed-bore chain guns + locked AGM / free-aim Hydra salvo
  const weaponsInactive = airwolf.state.crashed || mission.state.failed;
  const isFiringCannon = !weaponsInactive && input.fireCannon && !mission.isGunOverheated();
  if (!isFiringCannon) {
    mission.syncCannonTriggerReleased();
  }
  const canCannon = isFiringCannon && mission.canFireCannon();
  airwolfAudio.setCannonFiring(isFiringCannon, canCannon);
  if (!weaponsInactive && (canCannon || input.fireMissile)) {
    const gunAimPt = cameraController.computeGunBoreProjection(airwolf, world, mission);
    if (canCannon) {
      mission.fireCannon(cameraController.leftMuzzlePos, cameraController.rightMuzzlePos, gunAimPt);
      inputManager.gamepad.rumbleCannon();
    }
    if (input.fireMissile) {
      const locked = mission.getLockedTarget();
      const missileAimPt = cameraController.computeCrosshairAimPoint(locked, world);
      mission.fireMissile(
        cameraController.ventralMuzzlePos,
        missileAimPt,
        locked,
        cameraController.heliForwardVec
      );
      inputManager.gamepad.rumbleMissile();
    }
  }

  mission.update(dt, airwolf.state, camera, airwolf.applyDamage, airwolf.getWeaponMuzzles);
  if (!airwolf.state.crashed && airwolf.state.hull < prevHeloHull - 0.5) {
    inputManager.gamepad.rumbleImpact(0.65);
  }
  prevHeloHull = airwolf.state.hull;

  world.update(dt, airwolf.state.position);
  updateLairLighting(airwolf.state.position, airwolf.state.inLair, dt);

  cameraController.update(dt, airwolf, world, mission.state.cameraShake);
  hud.updateRadar(dt, airwolf.state, mission);
  syncHudFrame();
  cameraController.updateGunImpactProjection(true, airwolf, world, mission);
  hud.updateAttitude(dt, airwolf.state, cameraController.viewMode);

  renderer.render(scene, camera);
}

// Viewport resize, tab visibility lifecycle, and full GPU/audio teardown
function onResize() {
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(viewportWidth, viewportHeight);
  cameraController.resize(viewportWidth, viewportHeight);
  menuController.resize(viewportWidth, viewportHeight);
  hud.resize(viewportWidth, viewportHeight);
  needsStaticRender = true;
}

function onVisibilityChange() {
  if (document.hidden) {
    if (stateMachine.isPlaying || stateMachine.isMissionIntro) {
      setGamePaused(true);
    } else {
      menuMusic.pauseForVisibility();
      airwolfAudio.suspend();
    }
  } else {
    lastTime = performance.now();
    if (!stateMachine.isInSession) {
      menuMusic.resumeFromVisibility();
      if (!airwolfAudio.muted) airwolfAudio.resume();
    }
  }
}

function cleanupOnUnload() {
  if (disposed) return;
  disposed = true;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  window.removeEventListener('resize', onResize);
  document.removeEventListener('visibilitychange', onVisibilityChange);

  try { inputManager.dispose(); } catch {}
  try { menuController.dispose(); } catch {}
  try { hud.dispose(); } catch {}
  try { cameraController.dispose(); } catch {}
  try { menuMusic.dispose(); } catch {}
  try { airwolfAudio.dispose(); } catch {}
  try { mission?.dispose(); } catch {}
  try { airwolf?.dispose(); } catch {}
  try { world?.dispose(); } catch {}
  try { envResources?.sunsetRT.dispose(); } catch {}
  try { envResources?.lairRT.dispose(); } catch {}
  try { envResources?.alpineRT.dispose(); } catch {}
  try { renderer.dispose(); } catch {}
}

window.addEventListener('resize', onResize);
document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('beforeunload', cleanupOnUnload);
window.addEventListener('pagehide', cleanupOnUnload);

rafId = requestAnimationFrame(animate);
