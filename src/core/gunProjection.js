import * as THREE from 'three';
import { MAX_TERRAIN_OBSTACLE_Y } from './constants.js';

const GUN_CONVERGENCE_DIST = 520;
const GUN_MAX_RANGE = 760;

/**
 * Computes fixed-bore 30mm CCIP gun impact projection, renders the 3D ground
 * impact ring, updates the 2D HUD gun pipper, and computes crosshair aim points.
 */
export class GunProjection {
  constructor({ camera, scene, gunPipperEl = null, gunRangeEl = null }) {
    this.camera = camera;
    this._scene = scene;
    this._gunPipperEl = gunPipperEl;
    this._gunRangeEl = gunRangeEl;
    this._viewportWidth = window.innerWidth;
    this._viewportHeight = window.innerHeight;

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
    this._gunImpactGroundY = 0;
    this._gunProjValid = false;
    this._lastGunPipperKey = '';
    this._gunImpactOnTarget = false;
    this._lastGunRangeText = '';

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
  }

  computeGunBoreProjection(airwolf, world, mission) {
    airwolf.getWeaponMuzzles(
      this.leftMuzzlePos,
      this.rightMuzzlePos,
      this.ventralMuzzlePos,
      this.heliForwardVec
    );
    this._gunOriginPos.copy(this.leftMuzzlePos).add(this.rightMuzzlePos).multiplyScalar(0.5);

    let terrainDist = -1;
    let terrainGroundY = 0;
    const canHitTerrain =
      this._gunOriginPos.y <= MAX_TERRAIN_OBSTACLE_Y + 4 || this.heliForwardVec.y < -0.001;

    if (canHitTerrain) {
      let prevD = 0;
      for (let d = 18; d <= GUN_MAX_RANGE; d += 18) {
        this._raySamplePos.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, d);
        if (this._raySamplePos.y > MAX_TERRAIN_OBSTACLE_Y + 4) {
          if (this.heliForwardVec.y >= 0) break;
          prevD = d;
          continue;
        }
        const groundY = world.getGroundHeight(this._raySamplePos.x, this._raySamplePos.z);
        if (this._raySamplePos.y <= groundY + 0.5) {
          let lo = prevD;
          let hi = d;
          terrainGroundY = groundY;
          for (let k = 0; k < 4; k++) {
            const mid = (lo + hi) * 0.5;
            this._raySamplePos.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, mid);
            const midGy = world.getGroundHeight(this._raySamplePos.x, this._raySamplePos.z);
            if (this._raySamplePos.y <= midGy + 0.5) {
              hi = mid;
              terrainGroundY = midGy;
            } else {
              lo = mid;
            }
          }
          terrainDist = hi;
          break;
        }
        prevD = d;
      }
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
      this._gunImpactGroundY = -Infinity;
    } else if (terrainDist > 0) {
      this._gunImpactDist = terrainDist;
      this._gunImpactOnTarget = false;
      this._gunImpactOnGround = true;
      this._gunImpactGroundY = terrainGroundY;
    } else {
      this._gunImpactDist = GUN_CONVERGENCE_DIST;
      this._gunImpactOnTarget = false;
      this._gunImpactOnGround = false;
      this._gunImpactGroundY = 0;
    }

    this._gunImpactWorldPos
      .copy(this._gunOriginPos)
      .addScaledVector(this.heliForwardVec, this._gunImpactDist);
    const convergeDist = THREE.MathUtils.clamp(this._gunImpactDist, 140, GUN_CONVERGENCE_DIST);
    this._gunBoreAimPoint.copy(this._gunOriginPos).addScaledVector(this.heliForwardVec, convergeDist);
    this._gunProjValid = true;
    return this._gunBoreAimPoint;
  }

  hide() {
    this._gunProjValid = false;
    this._gunImpactRingMesh.visible = false;
    if (this._gunPipperEl && !this._gunPipperEl.classList.contains('is-hidden')) {
      this._gunPipperEl.classList.add('is-hidden');
    }
  }

  update(isActive, airwolf, world, mission) {
    if (!isActive || airwolf.state.crashed || airwolf.state.inLair) {
      this.hide();
      return;
    }

    if (!this._gunProjValid) {
      this.computeGunBoreProjection(airwolf, world, mission);
    }
    this._gunProjValid = false;

    if (this._gunImpactOnGround) {
      const gy =
        this._gunImpactGroundY > -1e6
          ? this._gunImpactGroundY
          : world.getGroundHeight(this._gunImpactWorldPos.x, this._gunImpactWorldPos.z);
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
        const qx = Math.round(sx * 2) * 0.5;
        const qy = Math.round(sy * 2) * 0.5;
        const pipKey = `${qx},${qy}`;
        if (pipKey !== this._lastGunPipperKey) {
          this._lastGunPipperKey = pipKey;
          this._gunPipperEl.style.transform = `translate3d(${qx}px, ${qy}px, 0) translate(-50%, -50%)`;
        }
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
