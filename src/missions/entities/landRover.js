import * as THREE from 'three';
import { ASSETS } from '../../core/constants.js';
import {
  cloneGltfSceneWithMaterials,
  createRadialShadowTexture,
  disposeObject3D,
  loadGltfCached,
} from '../../core/assets.js';
import { sampleCanyonCenterX } from '../../world/terrain.js';

const WHEEL_RADIUS = 0.445;
const CRUISE_SPEED = 5.5;
const MAX_HP = 220;

const LOOP_Z_NEAR = -175;
const LOOP_Z_FAR = -435;
const LOOP_HALF_WIDTH = 20;
const STRAIGHT_LEN = LOOP_Z_NEAR - LOOP_Z_FAR;
const TURN_ARC_LEN = Math.PI * LOOP_HALF_WIDTH;
const TOTAL_LOOP_LEN = 2 * STRAIGHT_LEN + 2 * TURN_ARC_LEN;

function samplePatrolLoopXZ(s, out) {
  const u = ((s % TOTAL_LOOP_LEN) + TOTAL_LOOP_LEN) % TOTAL_LOOP_LEN;

  if (u < STRAIGHT_LEN) {
    const z = LOOP_Z_NEAR - u;
    out.x = sampleCanyonCenterX(z) + LOOP_HALF_WIDTH;
    out.z = z;
  } else if (u < STRAIGHT_LEN + TURN_ARC_LEN) {
    const t = (u - STRAIGHT_LEN) / TURN_ARC_LEN;
    const angle = t * Math.PI;
    const z = LOOP_Z_FAR - Math.sin(angle) * LOOP_HALF_WIDTH;
    const xOffset = Math.cos(angle) * LOOP_HALF_WIDTH;
    out.x = sampleCanyonCenterX(z) + xOffset;
    out.z = z;
  } else if (u < 2 * STRAIGHT_LEN + TURN_ARC_LEN) {
    const d = u - (STRAIGHT_LEN + TURN_ARC_LEN);
    const z = LOOP_Z_FAR + d;
    out.x = sampleCanyonCenterX(z) - LOOP_HALF_WIDTH;
    out.z = z;
  } else {
    const t = (u - (2 * STRAIGHT_LEN + TURN_ARC_LEN)) / TURN_ARC_LEN;
    const angle = Math.PI + t * Math.PI;
    const z = LOOP_Z_NEAR - Math.sin(angle) * LOOP_HALF_WIDTH;
    const xOffset = Math.cos(angle) * LOOP_HALF_WIDTH;
    out.x = sampleCanyonCenterX(z) + xOffset;
    out.z = z;
  }
}

/**
 * Enemy 1976 Land Rover 101 FC Radio Body patrolling the northern canyon corridor.
 */
export function createLandRoverEnemy(parentGroup, getGroundHeight) {
  const root = new THREE.Group();
  root.name = 'Enemy_LandRover_101FC';
  root.visible = false;
  parentGroup.add(root);

  const shadowGeo = new THREE.PlaneGeometry(3.1, 5.4);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowTex = createRadialShadowTexture({
    size: 128,
    innerRadius: 14,
    outerRadius: 60,
    stops: [
      [0, 'rgba(10, 7, 5, 0.72)'],
      [0.6, 'rgba(10, 7, 5, 0.42)'],
      [1, 'rgba(10, 7, 5, 0.0)'],
    ],
  });
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.06;
  root.add(contactShadow);

  const modelPivot = new THREE.Group();
  root.add(modelPivot);

  const wheels = [];
  const frontSteerPivots = [];
  const chassisMaterials = [];
  let loadedModel = null;
  let modelLoaded = false;
  let loadStarted = false;
  let disposed = false;

  function ensureLoaded() {
    if (loadStarted || disposed) return;
    loadStarted = true;

    loadGltfCached(ASSETS.LANDROVER_MODEL)
      .then((gltf) => {
        if (disposed) return;
        const scene = cloneGltfSceneWithMaterials(gltf.scene);

        scene.traverse((child) => {
          if (!child.isMesh) return;
          const isDecal = child.name.includes('Decals');
          child.castShadow = !isDecal;
          child.receiveShadow = true;

          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const mat of mats) {
            if (!mat) continue;
            if (isDecal) {
              mat.polygonOffset = true;
              mat.polygonOffsetFactor = -2;
              mat.polygonOffsetUnits = -2;
            } else if (!mat.transparent) {
              chassisMaterials.push(mat);
            }
          }
        });

        const wheelNames = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'];
        for (const name of wheelNames) {
          const w = scene.getObjectByName(name);
          if (!w) continue;
          const isFront = name === 'Wheel_FL' || name === 'Wheel_FR';
          if (isFront) {
            const steerGroup = new THREE.Group();
            steerGroup.name = `Steer_${name}`;
            steerGroup.position.copy(w.position);
            w.parent.add(steerGroup);
            w.position.set(0, 0, 0);
            steerGroup.add(w);
            frontSteerPivots.push(steerGroup);
          }
          wheels.push(w);
        }

        loadedModel = scene;
        modelPivot.add(scene);
        modelLoaded = true;
      })
      .catch((err) => {
        console.error(`Failed to load ${ASSETS.LANDROVER_MODEL}:`, err);
      });
  }

  const state = {
    id: '101FC',
    kind: 'landrover',
    convoyId: 'RECON',
    isAA: false,
    hp: MAX_HP,
    maxHp: MAX_HP,
    destroyed: false,
    speed: CRUISE_SPEED,
    progress: 35,
    wheelSpin: 0,
    steerAngle: 0,
    prevYaw: 0,
    yawInitialized: false,
    dustTimer: 0,
    smokeTimer: 0,
    position: root.position,
    mesh: root,
    contactShadow,
  };

  const _posNow = new THREE.Vector3();
  const _posAhead = new THREE.Vector3();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

  function placeOnLoop(dt) {
    samplePatrolLoopXZ(state.progress, _posNow);
    samplePatrolLoopXZ(state.progress + 3.0, _posAhead);

    const dx = _posAhead.x - _posNow.x;
    const dz = _posAhead.z - _posNow.z;
    const yaw = Math.atan2(-dx, -dz);

    const groundY = getGroundHeight(_posNow.x, _posNow.z);
    root.position.set(_posNow.x, groundY, _posNow.z);

    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    const hFront = getGroundHeight(_posNow.x + fwdX * 1.4, _posNow.z + fwdZ * 1.4);
    const hRear = getGroundHeight(_posNow.x - fwdX * 1.4, _posNow.z - fwdZ * 1.4);
    const hRight = getGroundHeight(_posNow.x + rightX * 0.9, _posNow.z + rightZ * 0.9);
    const hLeft = getGroundHeight(_posNow.x - rightX * 0.9, _posNow.z - rightZ * 0.9);

    const pitch = Math.atan2(hFront - hRear, 2.8);
    const roll = Math.atan2(hLeft - hRight, 1.8);

    _euler.set(pitch, yaw, roll, 'YXZ');
    root.quaternion.setFromEuler(_euler);

    if (state.yawInitialized && dt > 1e-4) {
      let dYaw = yaw - state.prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const yawRate = dYaw / dt;
      const targetSteer = Math.max(-0.42, Math.min(0.42, yawRate * 1.15));
      state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, dt * 6.0);
    }
    state.prevYaw = yaw;
    state.yawInitialized = true;

    for (let i = 0; i < frontSteerPivots.length; i++) {
      frontSteerPivots[i].rotation.y = state.steerAngle;
    }
    for (let i = 0; i < wheels.length; i++) {
      wheels[i].rotation.x = state.wheelSpin;
    }
  }

  function reset() {
    ensureLoaded();
    state.hp = MAX_HP;
    state.destroyed = false;
    state.speed = CRUISE_SPEED;
    state.progress = 35;
    state.wheelSpin = 0;
    state.steerAngle = 0;
    state.yawInitialized = false;
    state.dustTimer = 0;
    state.smokeTimer = 0;
    contactShadow.scale.set(1, 1, 1);

    for (let i = 0; i < chassisMaterials.length; i++) {
      const m = chassisMaterials[i];
      if (m.userData && m.userData.origColor) {
        m.color.copy(m.userData.origColor);
        m.roughness = m.userData.origRoughness;
      }
    }
    placeOnLoop(0);
  }

  function markDestroyed() {
    state.destroyed = true;
    state.speed = 0;
    for (let i = 0; i < chassisMaterials.length; i++) {
      const m = chassisMaterials[i];
      if (!m.userData) m.userData = {};
      if (!m.userData.origColor) {
        m.userData.origColor = m.color.clone();
        m.userData.origRoughness = m.roughness;
      }
      m.color.setHex(0x1b1817);
      m.roughness = 0.95;
    }
  }

  function update(dt) {
    if (!root.visible) return;
    if (!modelLoaded) ensureLoaded();
    if (state.destroyed) return;

    const dist = state.speed * dt;
    state.progress = (state.progress + dist) % TOTAL_LOOP_LEN;
    state.wheelSpin -= dist / WHEEL_RADIUS;
    placeOnLoop(dt);
  }

  function setVisible(visible) {
    root.visible = Boolean(visible);
    if (visible) ensureLoaded();
  }

  function dispose() {
    disposed = true;
    parentGroup.remove(root);
    shadowGeo.dispose();
    shadowMat.dispose();
    shadowTex.dispose();
    if (loadedModel) {
      disposeObject3D(loadedModel, {
        disposeGeometries: false,
        disposeMaterials: true,
        disposeTextures: false,
      });
      loadedModel = null;
    }
  }

  return {
    state,
    group: root,
    ensureLoaded,
    reset,
    update,
    setVisible,
    markDestroyed,
    dispose,
  };
}
