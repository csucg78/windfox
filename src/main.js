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
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, viewportWidth / viewportHeight, 0.5, 7200);

// Lazy-loaded WorldManager, Airwolf vehicle, and mission manager
let worldManager = null;
let launchSeq = 0;
let airwolf = null;
let mission = null;

function getWorld() {
  return worldManager ? worldManager.getActiveWorld() : null;
}

// Audio subsystems
let menuController = null;
const airwolfAudio = new AirwolfAudio();
const menuMusic = new MenuMusic({
  src: ASSETS.AIRWOLF_THEME,
  volume: 0.52,
  ignoreGesture: (event) => {
    if (event.type === 'keydown' && event.code === 'KeyM') return true;
    const audioBtn = menuController?.optAudioBtnEl;
    const loadAudioBtn = menuController?.loadingAudioBtnEl;
    return Boolean(
      (audioBtn && event.target && audioBtn.contains(event.target)) ||
        (loadAudioBtn && event.target && loadAudioBtn.contains(event.target))
    );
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

const _hudFramePayload = {
  airwolfState: null,
  mission: null,
  camera,
  viewportWidth,
  viewportHeight,
  viewMode: 'external',
  mouseCyclicEnabled: false,
  mouseStickX: 0,
  mouseStickY: 0,
};

function syncHudFrame() {
  if (!airwolf || !mission) return;
  _hudFramePayload.airwolfState = airwolf.state;
  _hudFramePayload.mission = mission;
  _hudFramePayload.viewportWidth = viewportWidth;
  _hudFramePayload.viewportHeight = viewportHeight;
  _hudFramePayload.viewMode = cameraController.viewMode;
  _hudFramePayload.mouseCyclicEnabled = inputManager.mouseCyclicEnabled;
  _hudFramePayload.mouseStickX = inputManager.mouseStickX;
  _hudFramePayload.mouseStickY = inputManager.mouseStickY;
  hud.update(_hudFramePayload);
}

// 4-stage lazy-loader executed during the 4s rotating-helicopter loading screen
async function handleLoadStage(stage) {
  if (stage === 0) {
    const [{ DEFAULT_LANDSCAPE_ID, createWorldManager }, { SUN_DIRECTION }] = await Promise.all([
      import('./world/landscapes/index.js'),
      import('./world/sky.js'),
    ]);
    worldManager = createWorldManager({ scene, renderer, sunDirection: SUN_DIRECTION });
    await worldManager.loadLandscape(DEFAULT_LANDSCAPE_ID);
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
      (x, z) => (worldManager ? worldManager.getGroundHeight(x, z) : 0),
      airwolfAudio
    );
    await mission.loadMission(MISSIONS[0].mode);
    return true;
  }

  if (stage === 3) {
    const world = getWorld();
    if (!airwolf || !airwolf.state.modelLoaded || !world || !world.lair.loaded) {
      return false;
    }
    renderer.compile(scene, camera);
    worldManager.update(0, airwolf.state.position);
    worldManager.updateLighting(airwolf.state.position, airwolf.state.inLair, 0);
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
menuController = new MenuController({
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

// Session transitions
function startLevelIntro(missionMeta) {
  const world = getWorld();
  menuController.cancelDissolve();
  stateMachine.transition(ScreenState.MISSION_INTRO);
  cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });
  hud.showMissionIntro(missionMeta);
  cameraController.startIntro(world?.intro || null);
}

function endLevelIntro({ restoreHeloView = true } = {}) {
  if (!stateMachine.isMissionIntro) return;
  hud.hideMissionIntro();
  const world = getWorld();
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
    worldManager.updateLighting(airwolf.state.position, airwolf.state.inLair, 0, airwolf.state.slasActive);
    worldManager.update(0, airwolf.state.position);
    syncHudFrame();
    hud.updateSlas(0, airwolf.state, Boolean(world?.isNight));
  }
}

async function startMissionSortie(missionMeta) {
  if (!airwolf || !mission || !worldManager) return;
  const seq = ++launchSeq;
  inputManager.clear();
  hud.setPausedOverlay(false);
  hud.cancelToastTypewriter();
  hud.resetOverlayCache();

  const { world, changed } = await worldManager.loadLandscape(missionMeta?.map);
  if (seq !== launchSeq || disposed || !world) return;

  if (changed && airwolf.state.modelLoaded) {
    const sp = world.spawn;
    const spPos =
      sp && sp.position
        ? { x: sp.position[0], y: sp.position[1], z: sp.position[2] }
        : airwolf.state.position;
    worldManager.updateLighting(spPos, Boolean(sp ? sp.inLair : true), 0);
    worldManager.update(0, spPos);
    renderer.compile(scene, camera);
  }

  const spawn = world.spawn || null;
  airwolf.resetToLair(spawn);
  await mission.loadMission(missionMeta.mode);
  if (seq !== launchSeq || disposed) return;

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
  if (!airwolf || !mission || !getWorld()) return;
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

  const world = getWorld();
  if (cameraController.viewMode === 'cockpit') {
    cameraController.setViewMode('external', { airwolf, world, audio: airwolfAudio });
  }
  airwolfAudio.setCannonFiring(false);
  airwolfAudio.setFlightActive(false);

  if (airwolf && mission && world) {
    cameraController.resetOrbit();
    const spawn = world.spawn || null;
    airwolf.resetToLair(spawn);
    mission.reset();
    cameraController.resetChaseState(spawn);
    hud.updateAttitude(0, airwolf.state, cameraController.viewMode);
    hud.updateSlas(0, airwolf.state, false);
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
    onToggleViewMode: () => cameraController.toggleViewMode({ airwolf, world: getWorld(), audio: airwolfAudio }),
    onSetViewMode: (mode) => cameraController.setViewMode(mode, { airwolf, world: getWorld(), audio: airwolfAudio }),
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
      if (!mission || !airwolf) return;
      if (mission.state.complete && !mission.state.failed && !airwolf.state.crashed) {
        if (getNextPlayableMissionIndex(mission.state.mode) >= 0) {
          launchNextMission();
        }
        return;
      }
      if (!airwolf.state.crashed && !mission.state.failed) {
        const world = getWorld();
        if (!world || !world.isNight) {
          airwolf.state.slasActive = false;
          mission.showToast('SLAS NIGHT MODE — ONLY AVAILABLE AT NIGHT', 2.8);
          return;
        }
        airwolf.state.slasActive = !airwolf.state.slasActive;
        airwolfAudio.playTypingChar('X', 0.14);
        mission.showToast(
          airwolf.state.slasActive
            ? 'SLAS ENGAGED — STARLIGHT AMPLIFICATION SYSTEM ONLINE'
            : 'SLAS STANDBY — DIRECT OPTICAL NIGHT VIEW',
          3.2
        );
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

  const world = getWorld();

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
      worldManager.update(0, airwolf.state.position);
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

    airwolf.update(dt, IDLE_FLIGHT_INPUT, world.getGroundHeight, world.lair, world);
    airwolfAudio.update(dt, airwolf.state, IDLE_FLIGHT_INPUT);
    cameraController.updateIntroCamera(t);
    worldManager.update(dt, camera.position);
    worldManager.updateLighting(camera.position, false, dt);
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
  airwolf.update(dt, input, world.getGroundHeight, world.lair, world);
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

  cameraController.update(dt, airwolf, world, mission.state.cameraShake);
  worldManager.update(dt, airwolf.state.position);
  worldManager.updateLighting(
    airwolf.state.position,
    airwolf.state.inLair,
    dt,
    airwolf.state.slasActive,
    camera.position.y
  );

  hud.updateRadar(dt, airwolf.state, mission);
  syncHudFrame();
  cameraController.updateGunImpactProjection(true, airwolf, world, mission);
  hud.updateAttitude(dt, airwolf.state, cameraController.viewMode);
  hud.updateSlas(dt, airwolf.state, Boolean(world?.isNight));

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
  try { worldManager?.dispose(); } catch {}
  try { renderer.dispose(); } catch {}
}

window.addEventListener('resize', onResize);
document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('beforeunload', cleanupOnUnload);
window.addEventListener('pagehide', cleanupOnUnload);

rafId = requestAnimationFrame(animate);
