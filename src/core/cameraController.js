import * as THREE from 'three';

const DEFAULT_ORBIT_YAW = 0;
const DEFAULT_ORBIT_PITCH = 0.34;
const DEFAULT_ORBIT_DIST = 18;

const LEVEL_INTRO_DURATION_SEC = 3.0;
const LEVEL_INTRO_START_ANGLE = 0.52;
const LEVEL_INTRO_SWEEP_RAD = 0.92;

const GUN_CONVERGENCE_DIST = 520;
const GUN_MAX_RANGE = 760;

/**
 * Manages the Three.js camera rig for Airwolf:
 * - Gimbal-free 360° aerobatic external chase & orbit camera
 * - First-person cockpit camera with free-look
 * - 3-second aerial vista mission intro sweep
 * - Dynamic FOV boost, shockwave/turbo shake, 3D CCIP gun impact ring, and aiming projections
 */
export class CameraController {
  constructor({ camera, scene, gunPipperEl = null, gunRangeEl = null }) {
    this.camera = camera;
    this._scene = scene;
    this._gunPipperEl = gunPipperEl;
    this._gunRangeEl = gunRangeEl;

    this.viewMode = 'external';
    this._viewportWidth = window.innerWidth;
    this._viewportHeight = window.innerHeight;

    // Orbit & cockpit look state
    this._orbitYaw = DEFAULT_ORBIT_YAW;
    this._orbitPitch = DEFAULT_ORBIT_PITCH;
    this._orbitDistance = DEFAULT_ORBIT_DIST;
    this._targetOrbitYaw = DEFAULT_ORBIT_YAW;
    this._targetOrbitPitch = DEFAULT_ORBIT_PITCH;
    this._targetOrbitDistance = DEFAULT_ORBIT_DIST;

    this._cockpitLookYaw = 0;
    this._cockpitLookPitch = 0;
    this._targetCockpitLookYaw = 0;
    this._targetCockpitLookPitch = 0;

    this._crashCamYaw = 0;
    this._aeroBlend = 0;

    // 3-second aerial intro sweep state
    this.introDuration = LEVEL_INTRO_DURATION_SEC;
    this.introElapsed = 0;
    this._introConfig = {
      target: [0, 32, 0],
      radiusStart: 205,
      radiusEnd: 168,
      heightStart: 116,
      heightEnd: 92,
    };

    // Pre-allocated math scratch objects (zero per-frame allocations)
    this.chasePos = new THREE.Vector3(0, 4.2, 13.5);
    this.chaseTarget = new THREE.Vector3(0, 2.2, 0);
    this.chaseUp = new THREE.Vector3(0, 1, 0);
    this._desiredPos = new THREE.Vector3();
    this._desiredTarget = new THREE.Vector3();
    this._desiredUp = new THREE.Vector3(0, 1, 0);
    this._worldUpVec = new THREE.Vector3(0, 1, 0);
    this._heliFwd = new THREE.Vector3(0, 0, -1);
    this._heliUp = new THREE.Vector3(0, 1, 0);
    this._heliRight = new THREE.Vector3(1, 0, 0);
    this._levelFwd = new THREE.Vector3(0, 0, -1);
    this._levelRight = new THREE.Vector3(1, 0, 0);
    this._armForward = new THREE.Vector3(0, 0, -1);
    this._armUp = new THREE.Vector3(0, 1, 0);
    this._armRight = new THREE.Vector3(1, 0, 0);
    this._camViewDir = new THREE.Vector3();
    this._tmpUpCross = new THREE.Vector3();
    this._camOffset = new THREE.Vector3();
    this._lookOffset = new THREE.Vector3();
    this._identityQuat = new THREE.Quaternion();
    this._camUpQuat = new THREE.Quaternion();
    this._chaseSlerpQuat = new THREE.Quaternion();

    this._cockpitCamPos = new THREE.Vector3();
    this._cockpitCamQuat = new THREE.Quaternion();

    // Shared muzzle / aiming scratch vectors
    this.leftMuzzlePos = new THREE.Vector3();
    this.rightMuzzlePos = new THREE.Vector3();
    this.ventralMuzzlePos = new THREE.Vector3();
    this.heliForwardVec = new THREE.Vector3();
    this._camAimDir = new THREE.Vector3();
    this._aimTargetPoint = new THREE.Vector3();
    this._raySamplePos = new THREE.Vector3();
    this._gunOriginPos = new THREE.Vector3();
    this._gunImpactWorldPos = new THREE.Vector3();
    this._gunBoreAimPoint = new THREE.Vector3();
    this._gunProjScreenPos = new THREE.Vector3();

    this._gunImpactDist = GUN_CONVERGENCE_DIST;
    this._gunImpactOnGround = false;
    this._gunImpactOnTarget = false;
    this._lastGunRangeText = '';

    // 3D ground impact ring showing where 30mm rounds strike the desert floor
    const ringGeo = new THREE.RingGeometry(2.4, 3.3, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffcf5c,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this._gunImpactRingGeo = ringGeo;
    this._gunImpactRingMat = ringMat;
    this._gunImpactRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this._gunImpactRingMesh.visible = false;
    this._gunImpactRingMesh.renderOrder = 10;
    this._scene.add(this._gunImpactRingMesh);
  }

  resize(width, height) {
    this._viewportWidth = width;
    this._viewportHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setCrashCamYaw(yaw) {
    this._crashCamYaw = yaw;
  }

  resetChaseState(spawn = null) {
    if (spawn && spawn.position) {
      const yaw = spawn.yaw || 0;
      const pos = spawn.position;
      this.chasePos.set(
        pos[0] + Math.sin(yaw) * 14.5,
        pos[1] + 3.8,
        pos[2] + Math.cos(yaw) * 14.5
      );
      this.chaseTarget.set(
        pos[0] - Math.sin(yaw) * 8.0,
        pos[1] + 1.2,
        pos[2] - Math.cos(yaw) * 8.0
      );
    } else {
      this.chasePos.set(0, 4.2, 13.5);
      this.chaseTarget.set(0, 2.2, 0);
    }
    this.chaseUp.set(0, 1, 0);
    this.camera.up.set(0, 1, 0);
    this._aeroBlend = 0;
  }

  resetOrbit() {
    if (this.viewMode === 'cockpit') {
      this._targetCockpitLookYaw = 0;
      this._targetCockpitLookPitch = 0;
      return;
    }
    this._targetOrbitYaw = DEFAULT_ORBIT_YAW;
    this._targetOrbitPitch = DEFAULT_ORBIT_PITCH;
    this._targetOrbitDistance = DEFAULT_ORBIT_DIST;
  }

  applyWheelOrbit(deltaX, deltaY, altKey) {
    if (this.viewMode === 'cockpit') {
      if (altKey) {
        this._targetCockpitLookYaw = THREE.MathUtils.clamp(
          this._targetCockpitLookYaw - deltaX * 0.0045,
          -1.25,
          1.25
        );
        this._targetCockpitLookPitch = THREE.MathUtils.clamp(
          this._targetCockpitLookPitch - deltaY * 0.0035,
          -0.42,
          0.72
        );
      }
      return;
    }

    if (altKey) {
      this._targetOrbitYaw -= deltaX * 0.0055;
      this._targetOrbitPitch = THREE.MathUtils.clamp(
        this._targetOrbitPitch + deltaY * 0.0045,
        -0.32,
        1.25
      );
    } else {
      this._targetOrbitDistance = THREE.MathUtils.clamp(
        this._targetOrbitDistance + deltaY * 0.015,
        8,
        42
      );
    }
  }

  applyPointerDragOrbit(dx, dy) {
    if (this.viewMode === 'cockpit') {
      this._targetCockpitLookYaw = THREE.MathUtils.clamp(
        this._targetCockpitLookYaw - dx * 0.006,
        -1.25,
        1.25
      );
      this._targetCockpitLookPitch = THREE.MathUtils.clamp(
        this._targetCockpitLookPitch - dy * 0.005,
        -0.42,
        0.72
      );
      return;
    }
    this._targetOrbitYaw -= dx * 0.008;
    this._targetOrbitPitch = THREE.MathUtils.clamp(
      this._targetOrbitPitch + dy * 0.006,
      -0.32,
      1.25
    );
  }

  applyGamepadCameraPitch(pitchDelta, dt) {
    if (this.viewMode === 'cockpit') {
      this._targetCockpitLookPitch = THREE.MathUtils.clamp(
        this._targetCockpitLookPitch - pitchDelta * 1.45 * dt,
        -0.42,
        0.72
      );
    } else {
      this._targetOrbitPitch = THREE.MathUtils.clamp(
        this._targetOrbitPitch + pitchDelta * 1.35 * dt,
        -0.32,
        1.25
      );
    }
  }

  setViewMode(nextMode, { airwolf = null, world = null, audio = null } = {}) {
    const normalized = nextMode === 'cockpit' ? 'cockpit' : 'external';
    if (this.viewMode === normalized) return;
    this.viewMode = normalized;
    this.camera.near = this.viewMode === 'cockpit' ? 0.06 : 0.5;
    this.camera.updateProjectionMatrix();

    if (airwolf) airwolf.setViewMode(this.viewMode);
    if (audio) audio.setInteriorActive(this.viewMode === 'cockpit');

    if (this.viewMode === 'cockpit') {
      this._cockpitLookYaw = 0;
      this._cockpitLookPitch = 0;
      this._targetCockpitLookYaw = 0;
      this._targetCockpitLookPitch = 0;
      if (audio) audio.unlock();
    } else if (airwolf && world) {
      const {
        position,
        yaw,
        orientation,
        inLair,
        crashed,
        inverted = false,
        turbo,
        acroActive = false,
      } = airwolf.state;
      const inChimney = inLair && position.y < world.lair.rimY + 2;
      if (orientation && !crashed && !inChimney) {
        this._updateChaseRigBasis(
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
        const cosOY = Math.cos(this._orbitYaw);
        const sinOY = Math.sin(this._orbitYaw);
        const cosOP = Math.cos(this._orbitPitch);
        const sinOP = Math.sin(this._orbitPitch);
        this.chasePos
          .copy(position)
          .addScaledVector(this._armForward, -cosOY * cosOP * this._orbitDistance)
          .addScaledVector(this._armRight, sinOY * cosOP * this._orbitDistance)
          .addScaledVector(this._armUp, sinOP * this._orbitDistance);
        this.chaseTarget.copy(position).addScaledVector(this._armForward, 14);
        this.chaseUp.copy(this._armUp);
      } else {
        const totalYaw = yaw + this._orbitYaw;
        const horizDist = Math.cos(this._orbitPitch) * this._orbitDistance;
        this.chasePos.set(
          position.x + Math.sin(totalYaw) * horizDist,
          position.y + Math.sin(this._orbitPitch) * this._orbitDistance,
          position.z + Math.cos(totalYaw) * horizDist
        );
        this.chaseTarget.copy(position);
        this.chaseUp.set(0, 1, 0);
        this._aeroBlend = 0;
      }
      this.camera.up.copy(this.chaseUp);
    }
  }

  toggleViewMode(ctx) {
    this.setViewMode(this.viewMode === 'cockpit' ? 'external' : 'cockpit', ctx);
  }

  startIntro(introConfig = null) {
    this.introElapsed = 0;
    this._introConfig = introConfig || {
      target: [0, 32, 0],
      radiusStart: 205,
      radiusEnd: 168,
      heightStart: 116,
      heightEnd: 92,
    };
    this.camera.fov = 56;
    this.camera.updateProjectionMatrix();
    this.updateIntroCamera(0);
  }

  updateIntroCamera(t) {
    const cfg = this._introConfig;
    const angle = LEVEL_INTRO_START_ANGLE + t * LEVEL_INTRO_SWEEP_RAD;
    const radius = THREE.MathUtils.lerp(cfg.radiusStart, cfg.radiusEnd, t);
    const camY = THREE.MathUtils.lerp(cfg.heightStart, cfg.heightEnd, t);
    const target = cfg.target;
    this.camera.position.set(
      target[0] + Math.sin(angle) * radius,
      camY,
      target[2] + Math.cos(angle) * radius
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(target[0], target[1], target[2]);
  }

  snapDefaultFov() {
    this.camera.fov = this.viewMode === 'cockpit' ? 66 : 60;
    this.camera.updateProjectionMatrix();
  }

  _updateChaseRigBasis(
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
    this._levelFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this._levelRight.set(Math.cos(yaw), 0, -Math.sin(yaw));

    if (orientation && !crashed) {
      this._heliFwd.set(0, 0, -1).applyQuaternion(orientation).normalize();
      this._heliUp.set(0, 1, 0).applyQuaternion(orientation).normalize();
      this._heliRight.set(1, 0, 0).applyQuaternion(orientation).normalize();
    } else {
      this._heliFwd.copy(this._levelFwd);
      this._heliUp.copy(this._worldUpVec);
      this._heliRight.copy(this._levelRight);
    }

    let targetAeroBlend = 0;
    if (!inChimney && !crashed) {
      const pitchTrigger = THREE.MathUtils.clamp((Math.abs(this._heliFwd.y) - 0.58) / 0.28, 0, 1);
      const bankTrigger = THREE.MathUtils.clamp((0.55 - this._heliUp.y) / 0.4, 0, 1);
      const acroTiltTrigger =
        acroActive && (Math.abs(this._heliFwd.y) > 0.32 || this._heliUp.y < 0.82) ? 1 : 0;
      const modeTrigger = inverted ? 1 : acroTiltTrigger;
      targetAeroBlend = Math.max(pitchTrigger, bankTrigger, modeTrigger);
    }

    if (instant) {
      this._aeroBlend = targetAeroBlend;
    } else {
      const aeroLerp = 1 - Math.exp(-(targetAeroBlend > this._aeroBlend ? 5.5 : 2.6) * dt);
      this._aeroBlend = THREE.MathUtils.lerp(this._aeroBlend, targetAeroBlend, aeroLerp);
    }

    this._armForward.copy(this._levelFwd).lerp(this._heliFwd, this._aeroBlend);
    if (this._armForward.lengthSq() < 1e-4) {
      this._armForward.copy(this._heliFwd);
    }
    this._armForward.normalize();

    if (this._worldUpVec.dot(this._heliUp) < -0.999) {
      this._camUpQuat.setFromAxisAngle(this._armForward, Math.PI);
    } else {
      this._camUpQuat.setFromUnitVectors(this._worldUpVec, this._heliUp);
    }
    this._chaseSlerpQuat.slerpQuaternions(this._identityQuat, this._camUpQuat, this._aeroBlend);
    this._desiredUp.copy(this._worldUpVec).applyQuaternion(this._chaseSlerpQuat).normalize();

    if (this._armRight.crossVectors(this._armForward, this._desiredUp).lengthSq() < 1e-5) {
      this._armRight.copy(this._levelRight).lerp(this._heliRight, this._aeroBlend);
      if (this._armRight.lengthSq() < 1e-4) this._armRight.copy(this._heliRight);
      this._armRight.normalize();
    } else {
      this._armRight.normalize();
    }
    this._armUp.crossVectors(this._armRight, this._armForward);
    if (this._armUp.lengthSq() < 1e-5) {
      this._armUp.copy(this.chaseUp);
    }
    this._armUp.normalize();
    this._armRight.crossVectors(this._armForward, this._armUp).normalize();
  }

  update(dt, airwolf, world, cameraShake = 0) {
    const {
      position,
      yaw,
      turbo,
      speed,
      orientation,
      inverted = false,
      acroActive = false,
      gLoad = 1.0,
      gearSpinOut = false,
      crashed = false,
      inLair = false,
    } = airwolf.state;
    const orbitLerp = 1 - Math.exp(-10 * dt);

    if (this.viewMode === 'cockpit') {
      this._cockpitLookYaw = THREE.MathUtils.lerp(
        this._cockpitLookYaw,
        this._targetCockpitLookYaw,
        orbitLerp
      );
      this._cockpitLookPitch = THREE.MathUtils.lerp(
        this._cockpitLookPitch,
        this._targetCockpitLookPitch,
        orbitLerp
      );
      airwolf.getCockpitCameraTransform(
        this._cockpitCamPos,
        this._cockpitCamQuat,
        this._cockpitLookYaw,
        this._cockpitLookPitch
      );

      if ((turbo && speed > 45) || gearSpinOut || cameraShake > 0.005) {
        const turboShake = turbo && speed > 45 ? Math.min(0.012, (speed - 45) * 0.00014) : 0;
        const spinShake = gearSpinOut ? 0.028 : 0;
        const shake = turboShake + spinShake + cameraShake * 0.25;
        this.camera.position.set(
          this._cockpitCamPos.x + (Math.random() - 0.5) * shake,
          this._cockpitCamPos.y + (Math.random() - 0.5) * shake,
          this._cockpitCamPos.z + (Math.random() - 0.5) * shake
        );
      } else {
        this.camera.position.copy(this._cockpitCamPos);
      }
      this.camera.quaternion.copy(this._cockpitCamQuat);
    } else {
      this._orbitYaw = THREE.MathUtils.lerp(this._orbitYaw, this._targetOrbitYaw, orbitLerp);
      this._orbitPitch = THREE.MathUtils.lerp(this._orbitPitch, this._targetOrbitPitch, orbitLerp);
      this._orbitDistance = THREE.MathUtils.lerp(
        this._orbitDistance,
        this._targetOrbitDistance,
        orbitLerp
      );

      const inChimney = inLair && position.y < world.lair.rimY + 2;
      const spinOrCrashed = Boolean(crashed || gearSpinOut);
      const gPullback = spinOrCrashed ? 0 : THREE.MathUtils.clamp((gLoad - 1.2) * 0.85, 0, 2.8);
      const rawDist = spinOrCrashed
        ? Math.min(28, this._orbitDistance + 6)
        : (turbo ? this._orbitDistance + 4 : this._orbitDistance) + gPullback;
      const dist = inChimney ? Math.min(rawDist, spinOrCrashed ? 14.0 : 12.0) : rawDist;
      const camBaseYaw = crashed ? this._crashCamYaw : yaw;

      this._updateChaseRigBasis(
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

      const cosOY = Math.cos(this._orbitYaw);
      const sinOY = Math.sin(this._orbitYaw);
      const cosOP = Math.cos(this._orbitPitch);
      const sinOP = Math.sin(this._orbitPitch);

      this._camOffset
        .copy(this._armForward)
        .multiplyScalar(-cosOY * cosOP * dist)
        .addScaledVector(this._armRight, sinOY * cosOP * dist)
        .addScaledVector(this._armUp, sinOP * dist);
      this._desiredPos.copy(position).add(this._camOffset);

      const camGround = world.getGroundHeight(this._desiredPos.x, this._desiredPos.z) + 1.5;
      if (this._desiredPos.y < camGround) {
        this._desiredPos.y = camGround;
      }

      if (inChimney) {
        const camR = Math.hypot(this._desiredPos.x, this._desiredPos.z);
        const maxCamR = Math.max(3.5, world.lair.getInnerRadius(this._desiredPos.y) - 1.5);
        if (camR > maxCamR && camR > 1e-4) {
          const s = maxCamR / camR;
          this._desiredPos.x *= s;
          this._desiredPos.z *= s;
        }
      }

      if (spinOrCrashed) {
        this._desiredTarget.copy(position);
      } else {
        const orbitDeviation = Math.hypot(this._orbitYaw, this._orbitPitch - DEFAULT_ORBIT_PITCH);
        const orbitBlend = Math.min(1, orbitDeviation * 2.5);
        const leadScale = inChimney ? 0.35 : 1.0;
        const lookLead = 14 * (1 - orbitBlend) * leadScale;
        const lookHeight = THREE.MathUtils.lerp(1.8, 0.8, orbitBlend);

        this._lookOffset
          .copy(this._armForward)
          .multiplyScalar(lookLead)
          .addScaledVector(this._armUp, lookHeight);
        this._desiredTarget.copy(position).add(this._lookOffset);
      }

      const posSmoothing = 1 - Math.exp(-4.8 * dt);
      const lookSmoothing = 1 - Math.exp(-6.5 * dt);
      const upSmoothing = 1 - Math.exp(-6.0 * dt);
      this.chasePos.lerp(this._desiredPos, posSmoothing);
      this.chaseTarget.lerp(this._desiredTarget, lookSmoothing);
      this.chaseUp.lerp(this._armUp, upSmoothing);
      if (this.chaseUp.lengthSq() < 1e-4) {
        this.chaseUp.copy(this._armUp);
      }
      this.chaseUp.normalize();

      const turboShake = turbo && speed > 45 ? Math.min(0.18, (speed - 45) * 0.002) : 0;
      const spinShake = gearSpinOut ? 0.32 : 0;
      const totalShake = turboShake + spinShake + cameraShake;
      if (totalShake > 0.005) {
        this.camera.position.set(
          this.chasePos.x + (Math.random() - 0.5) * totalShake,
          this.chasePos.y + (Math.random() - 0.5) * totalShake,
          this.chasePos.z + (Math.random() - 0.5) * totalShake
        );
      } else {
        this.camera.position.copy(this.chasePos);
      }

      this._camViewDir.subVectors(this.chaseTarget, this.camera.position);
      const viewLenSq = this._camViewDir.lengthSq();
      if (viewLenSq > 1e-6) {
        this._camViewDir.divideScalar(Math.sqrt(viewLenSq));
        if (Math.abs(this._camViewDir.dot(this.chaseUp)) > 0.995) {
          this._tmpUpCross.crossVectors(this._armRight, this._camViewDir);
          if (this._tmpUpCross.lengthSq() > 1e-6) {
            this.chaseUp.copy(this._tmpUpCross).normalize();
          }
        }
      }
      this.camera.up.copy(this.chaseUp);
      this.camera.lookAt(this.chaseTarget);
    }

    // Dynamic FOV scaling with true 3D airspeed, Turbo Mach mode, and high-G maneuvers
    const baseFov = this.viewMode === 'cockpit' ? 66 : 60;
    const speedExtra = speed > 60 ? Math.min(1, (speed - 60) / 280) : 0;
    const gFovKick = crashed ? 0 : THREE.MathUtils.clamp((gLoad - 1.5) * 0.7, 0, 2.5);
    const targetFov =
      this.viewMode === 'cockpit'
        ? Math.min(80, baseFov + speedExtra * 8 + (turbo ? 5 : 0))
        : Math.min(82, baseFov + speedExtra * 14 + (turbo ? 6 : 0) + gFovKick);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-5 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Traces the fixed forward 30mm gun bore (no auto-lock) to compute the exact
   * 3D impact point on terrain or targets plus the converged aim point.
   */
  computeGunBoreProjection(airwolf, world, mission) {
    airwolf.getWeaponMuzzles(
      this.leftMuzzlePos,
      this.rightMuzzlePos,
      this.ventralMuzzlePos,
      this.heliForwardVec
    );
    this._gunOriginPos.copy(this.leftMuzzlePos).add(this.rightMuzzlePos).multiplyScalar(0.5);

    let terrainDist = -1;
    let prevD = 0;
    for (let d = 18; d <= GUN_MAX_RANGE; d += 18) {
      this._raySamplePos.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, d);
      const groundY = world.getGroundHeight(this._raySamplePos.x, this._raySamplePos.z);
      if (this._raySamplePos.y <= groundY + 0.5) {
        let lo = prevD;
        let hi = d;
        for (let k = 0; k < 4; k++) {
          const mid = (lo + hi) * 0.5;
          this._raySamplePos.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, mid);
          if (this._raySamplePos.y <= world.getGroundHeight(this._raySamplePos.x, this._raySamplePos.z) + 0.5) {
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

    const maxTargetCheck = terrainDist > 0 ? terrainDist : GUN_MAX_RANGE;
    const targetDist = mission.raycastTargets(
      this._gunOriginPos,
      this.heliForwardVec,
      maxTargetCheck,
      5.0
    );

    if (targetDist > 0) {
      this._gunImpactDist = targetDist;
      this._gunImpactOnTarget = true;
      this._gunImpactOnGround = true;
    } else if (terrainDist > 0) {
      this._gunImpactDist = terrainDist;
      this._gunImpactOnTarget = false;
      this._gunImpactOnGround = true;
    } else {
      this._gunImpactDist = GUN_CONVERGENCE_DIST;
      this._gunImpactOnTarget = false;
      this._gunImpactOnGround = false;
    }

    this._gunImpactWorldPos
      .copy(this._gunOriginPos)
      .addScaledVector(this.heliForwardVec, this._gunImpactDist);
    const convergeDist = THREE.MathUtils.clamp(this._gunImpactDist, 140, GUN_CONVERGENCE_DIST);
    this._gunBoreAimPoint.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, convergeDist);
    return this._gunBoreAimPoint;
  }

  hideGunImpactProjection() {
    this._gunImpactRingMesh.visible = false;
    if (this._gunPipperEl && !this._gunPipperEl.classList.contains('is-hidden')) {
      this._gunPipperEl.classList.add('is-hidden');
    }
  }

  updateGunImpactProjection(isActive, airwolf, world, mission) {
    if (!isActive || airwolf.state.crashed || airwolf.state.inLair) {
      this.hideGunImpactProjection();
      return;
    }

    this.computeGunBoreProjection(airwolf, world, mission);

    if (this._gunImpactOnGround) {
      const gy = world.getGroundHeight(this._gunImpactWorldPos.x, this._gunImpactWorldPos.z);
      this._gunImpactRingMesh.position.set(
        this._gunImpactWorldPos.x,
        Math.max(this._gunImpactWorldPos.y, gy + 0.35),
        this._gunImpactWorldPos.z
      );
      const ringScale = THREE.MathUtils.clamp(0.7 + this._gunImpactDist / 260, 0.75, 2.8);
      this._gunImpactRingMesh.scale.setScalar(ringScale);
      this._gunImpactRingMat.color.setHex(this._gunImpactOnTarget ? 0xff4f42 : 0xffcf5c);
      this._gunImpactRingMat.opacity = this._gunImpactOnTarget ? 0.92 : 0.68;
      this._gunImpactRingMesh.visible = true;
    } else {
      this._gunImpactRingMesh.visible = false;
    }

    if (this._gunPipperEl) {
      this.camera.updateMatrixWorld();
      this._gunProjScreenPos.copy(this._gunImpactWorldPos).project(this.camera);
      const inFront = this._gunProjScreenPos.z >= -1 && this._gunProjScreenPos.z <= 1;
      const sx = (this._gunProjScreenPos.x * 0.5 + 0.5) * this._viewportWidth;
      const sy = (-this._gunProjScreenPos.y * 0.5 + 0.5) * this._viewportHeight;
      const onScreen =
        inFront &&
        sx >= 16 &&
        sx <= this._viewportWidth - 16 &&
        sy >= 16 &&
        sy <= this._viewportHeight - 16;

      if (onScreen) {
        this._gunPipperEl.classList.remove('is-hidden');
        this._gunPipperEl.classList.toggle('is-on-target', this._gunImpactOnTarget);
        this._gunPipperEl.classList.toggle('is-airborne', !this._gunImpactOnGround);
        this._gunPipperEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
        if (this._gunRangeEl) {
          const rangeText = this._gunImpactOnTarget
            ? `TGT ${Math.round(this._gunImpactDist)}M`
            : `${Math.round(this._gunImpactDist)}M`;
          if (rangeText !== this._lastGunRangeText) {
            this._lastGunRangeText = rangeText;
            this._gunRangeEl.textContent = rangeText;
          }
        }
      } else {
        this._gunPipperEl.classList.add('is-hidden');
      }
    }
  }

  computeCrosshairAimPoint(lockedTarget, world) {
    if (lockedTarget && !lockedTarget.destroyed) {
      const aimY = lockedTarget.aimOffsetY ?? 2.0;
      this._aimTargetPoint.set(
        lockedTarget.position.x,
        lockedTarget.position.y + aimY,
        lockedTarget.position.z
      );
      return this._aimTargetPoint;
    }
    this.camera.getWorldDirection(this._camAimDir);
    for (let d = 140; d <= 680; d += 20) {
      this._raySamplePos.copy(this.camera.position).addScaledVector(this._camAimDir, d);
      if (this._raySamplePos.y <= world.getGroundHeight(this._raySamplePos.x, this._raySamplePos.z) + 1.0) {
        this._aimTargetPoint.copy(this._raySamplePos);
        return this._aimTargetPoint;
      }
    }
    this._aimTargetPoint.copy(this.camera.position).addScaledVector(this._camAimDir, 520);
    return this._aimTargetPoint;
  }

  dispose() {
    this._scene.remove(this._gunImpactRingMesh);
    this._gunImpactRingGeo.dispose();
    this._gunImpactRingMat.dispose();
  }
}
