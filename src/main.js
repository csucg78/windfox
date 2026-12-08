import * as THREE from 'three';
import { createDesertWorld } from './terrain.js';
import { createWindFox } from './helicopter.js';

const canvas = document.getElementById('game-canvas');
const hudEl = document.getElementById('hud');
const altEl = document.getElementById('hud-alt');
const spdEl = document.getElementById('hud-spd');
const hdgEl = document.getElementById('hud-hdg');
const modeEl = document.getElementById('hud-mode');

// Renderer setup
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

// Scene & camera
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.5,
  2400
);

// 1980s desert sunset lighting
const hemiLight = new THREE.HemisphereLight(0xffb07a, 0x3b1d2e, 0.85);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffcf8b, 2.3);
sunLight.position.set(140, 130, -320);
scene.add(sunLight);

const rimLight = new THREE.DirectionalLight(0x5da9ff, 0.75);
rimLight.position.set(-120, 90, 200);
scene.add(rimLight);

// World & player aircraft
const desert = createDesertWorld(scene);
const windfox = createWindFox();
scene.add(windfox.group);

// Keyboard input state
const keys = new Set();
let turboToggleQueued = false;

const preventedKeys = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

window.addEventListener('keydown', (event) => {
  if (preventedKeys.has(event.code)) {
    event.preventDefault();
  }
  if (event.code === 'KeyF' && !event.repeat) {
    turboToggleQueued = true;
  }
  keys.add(event.code);
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('blur', () => {
  keys.clear();
});

function readInput() {
  const thrust =
    (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
    (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const yaw =
    (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) -
    (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  const strafe = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  const vertical =
    (keys.has('Space') ? 1 : 0) -
    (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0);

  const toggleTurbo = turboToggleQueued;
  turboToggleQueued = false;

  return { thrust, yaw, strafe, vertical, toggleTurbo };
}

// Smooth damped chase camera state
const chasePos = new THREE.Vector3(0, 25, 48);
const chaseTarget = new THREE.Vector3(0, 18, 0);
const desiredPos = new THREE.Vector3();
const desiredTarget = new THREE.Vector3();
const camOffset = new THREE.Vector3();
const lookOffset = new THREE.Vector3();

let lastTime = performance.now();

function updateHUD() {
  const { position, yaw, turbo, speed } = windfox.state;

  const altFeet = Math.max(0, Math.round(position.y * 12));
  const knots = Math.round(speed * 5.2);
  const mach = (speed / 130).toFixed(2);

  // Convert Three.js yaw (0 = -Z North) to compass degrees (0..359)
  const headingDeg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360;

  altEl.textContent = `${String(altFeet).padStart(4, '0')} FT`;
  spdEl.textContent = turbo ? `M ${mach} (${knots} KTS)` : `${String(knots).padStart(3, '0')} KTS`;
  hdgEl.textContent = `${String(Math.round(headingDeg)).padStart(3, '0')}°`;
  modeEl.textContent = turbo ? 'TURBO MACH' : 'CRUISE';

  hudEl.classList.toggle('turbo-active', turbo);
}

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  const input = readInput();
  windfox.update(dt, input, desert.getGroundHeight);

  // Update chase camera
  const { position, yaw, turbo, speed } = windfox.state;
  const distBack = turbo ? 22 : 18;
  const heightAbove = turbo ? 5.8 : 6.4;

  camOffset.set(Math.sin(yaw) * distBack, heightAbove, Math.cos(yaw) * distBack);
  desiredPos.copy(position).add(camOffset);

  // Keep camera above terrain surface
  const camGround = desert.getGroundHeight(desiredPos.x, desiredPos.z) + 2.5;
  if (desiredPos.y < camGround) {
    desiredPos.y = camGround;
  }

  lookOffset.set(-Math.sin(yaw) * 14, 1.8, -Math.cos(yaw) * 14);
  desiredTarget.copy(position).add(lookOffset);

  const posSmoothing = 1 - Math.exp(-6.5 * dt);
  const lookSmoothing = 1 - Math.exp(-9.0 * dt);
  chasePos.lerp(desiredPos, posSmoothing);
  chaseTarget.lerp(desiredTarget, lookSmoothing);

  // Subtle high-speed airframe vibration in Turbo mode
  if (turbo && speed > 45) {
    const shake = Math.min(0.18, (speed - 45) * 0.002);
    camera.position.set(
      chasePos.x + (Math.random() - 0.5) * shake,
      chasePos.y + (Math.random() - 0.5) * shake,
      chasePos.z + (Math.random() - 0.5) * shake
    );
  } else {
    camera.position.copy(chasePos);
  }

  camera.lookAt(chaseTarget);

  // Dynamic FOV kick in Turbo Mach mode
  const targetFov = turbo ? 76 : 60;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }

  updateHUD();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

requestAnimationFrame(animate);
