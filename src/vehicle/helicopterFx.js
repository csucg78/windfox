import * as THREE from 'three';
import { AIRWOLF_MODEL_SPEC } from './airwolfModelSpec.js';

const TRAIL_POINTS = 20;

function createHeliShadowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  const outer = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx);
  outer.addColorStop(0.0, 'rgba(24, 12, 8, 0.52)');
  outer.addColorStop(0.42, 'rgba(28, 14, 9, 0.28)');
  outer.addColorStop(0.75, 'rgba(32, 16, 10, 0.11)');
  outer.addColorStop(1.0, 'rgba(32, 16, 10, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(0.36, 0.78);
  const core = ctx.createRadialGradient(0, 0, 2, 0, 0, cx * 0.78);
  core.addColorStop(0.0, 'rgba(14, 7, 5, 0.78)');
  core.addColorStop(0.55, 'rgba(18, 9, 6, 0.38)');
  core.addColorStop(1.0, 'rgba(18, 9, 6, 0.0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, cx * 0.78, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages Airwolf's visual flight FX:
 * - Outdoor AGL-attenuated contact shadow
 * - Low-altitude swirling desert sand rotor downwash ring (custom GLSL)
 * - High-G / high-speed sponson-tip condensation ribbons
 * - Twin rear turbojet afterburner flame cones
 *
 * Dimensions and emitter offsets are driven by `modelSpec` and updated via
 * `applySockets()` when Blender `Socket_Afterburner_*` / `Socket_WingTrail_*`
 * Empty nodes are present in the loaded GLB.
 */
export function createHelicopterFx(
  group,
  modelContainer,
  groundEffectsGroup,
  modelSpec = AIRWOLF_MODEL_SPEC
) {
  const fxCfg = modelSpec.fx || AIRWOLF_MODEL_SPEC.fx;
  const socketCfg = modelSpec.sockets || AIRWOLF_MODEL_SPEC.sockets;
  const gearDownClearance = modelSpec.clearance?.gearDown ?? 1.35;

  // 1. Contact shadow
  const shadowSize = fxCfg.contactShadow || { width: 14.5, length: 16.5 };
  const contactShadowTex = createHeliShadowTexture();
  const contactShadowGeo = new THREE.PlaneGeometry(shadowSize.width, shadowSize.length);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadowMesh.visible = false;
  contactShadowMesh.renderOrder = 1;
  groundEffectsGroup.add(contactShadowMesh);

  // 2. Swirling desert sand downwash ring
  const downwashSize = fxCfg.downwash?.size ?? 24;
  const downwashGeo = new THREE.PlaneGeometry(downwashSize, downwashSize);
  downwashGeo.rotateX(-Math.PI / 2);
  const downwashUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 0 },
  };
  const downwashMat = new THREE.ShaderMaterial({
    uniforms: downwashUniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoisePeriodic(vec2 p, float periodX) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float ix0 = mod(i.x, periodX);
        float ix1 = mod(i.x + 1.0, periodX);
        float a = hash21(vec2(ix0, i.y));
        float b = hash21(vec2(ix1, i.y));
        float c = hash21(vec2(ix0, i.y + 1.0));
        float d = hash21(vec2(ix1, i.y + 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r >= 1.0) discard;

        float angleNorm = atan(p.y, p.x) * 0.15915494 + 0.5;
        vec2 swirlA = vec2(angleNorm * 14.0 - uTime * 2.4, r * 6.5 - uTime * 3.8);
        vec2 swirlB = vec2(angleNorm * 24.0 + uTime * 1.6, r * 10.5 - uTime * 5.2);
        float n = vnoisePeriodic(swirlA, 14.0) * 0.62 + vnoisePeriodic(swirlB, 24.0) * 0.38;

        float innerMask = smoothstep(0.14, 0.42, r);
        float outerMask = 1.0 - smoothstep(0.56, 1.0, r);
        float ring = innerMask * outerMask;
        float wisps = smoothstep(0.26, 0.84, n);
        float alpha = ring * (0.42 + 0.58 * wisps) * uIntensity * 0.58;
        if (alpha < 0.005) discard;

        vec3 dustCol = mix(vec3(0.68, 0.36, 0.22), vec3(0.92, 0.66, 0.42), n);
        gl_FragColor = vec4(dustCol, alpha);
      }
    `,
  });
  const downwashMesh = new THREE.Mesh(downwashGeo, downwashMat);
  downwashMesh.visible = false;
  downwashMesh.renderOrder = 2;
  groundEffectsGroup.add(downwashMesh);

  // 3. Twin rear turbojet afterburner flame cones
  const abCfg = fxCfg.afterburner || { coneRadius: 0.18, coneLength: 1.7, color: 0xff9b3d };
  const flameGeo = new THREE.ConeGeometry(abCfg.coneRadius, abCfg.coneLength, 14);
  flameGeo.rotateX(-Math.PI / 2);
  const afterburnerSpecs = [
    { key: 'afterburnerStbd', fallback: [-0.84, 0.7, -0.85] },
    { key: 'afterburnerPort', fallback: [0.84, 0.7, -0.85] },
  ];
  const afterburners = [];
  for (let i = 0; i < afterburnerSpecs.length; i++) {
    const abSpec = afterburnerSpecs[i];
    const pos = socketCfg[abSpec.key]?.position || abSpec.fallback;
    const flameMat = new THREE.MeshBasicMaterial({
      color: abCfg.color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(pos[0], pos[1], pos[2]);
    flame.visible = false;
    modelContainer.add(flame);
    afterburners.push({ key: abSpec.key, mesh: flame });
  }

  // Helper converting a modelContainer-local position into hullPivot basis offsets
  const tmpLocalPt = new THREE.Vector3();
  function modelLocalToBasisOffset(posLike, outOffset) {
    modelContainer.updateMatrix();
    if (Array.isArray(posLike)) {
      tmpLocalPt.set(posLike[0], posLike[1], posLike[2]);
    } else {
      tmpLocalPt.copy(posLike);
    }
    tmpLocalPt.applyMatrix4(modelContainer.matrix);
    // hullPivot basis: right = +X, up = +Y, fwd = -Z
    outOffset.right = tmpLocalPt.x;
    outOffset.up = tmpLocalPt.y;
    outOffset.fwd = -tmpLocalPt.z;
  }

  // 4. Pre-allocated sponson-tip condensation / vortex ribbons
  const trailSocketKeys = [
    { key: 'wingTrailPort', fallback: [1.88, 0.68, 0.45] },
    { key: 'wingTrailStbd', fallback: [-1.88, 0.68, 0.45] },
  ];
  const wingTrails = trailSocketKeys.map(({ key, fallback }) => {
    const positions = new Float32Array(TRAIL_POINTS * 2 * 3);
    const indices = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xeaf6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);

    const basisOffset = { right: 0, up: 0, fwd: 0 };
    modelLocalToBasisOffset(socketCfg[key]?.position || fallback, basisOffset);

    return {
      socketKey: key,
      basisOffset,
      samples: Array.from({ length: TRAIL_POINTS }, () => new THREE.Vector3()),
      positions,
      posAttr,
      geo,
      mat,
      mesh,
    };
  });

  const groundEffectUp = new THREE.Vector3(0, 1, 0);
  const groundSlopeNormal = new THREE.Vector3(0, 1, 0);
  const groundSlopeQuat = new THREE.Quaternion();
  const groundYawQuat = new THREE.Quaternion();
  const tmpTipPos = new THREE.Vector3();
  const tmpTrailTangent = new THREE.Vector3();
  const tmpTrailWidthDir = new THREE.Vector3();
  let downwashClock = 0;
  let trailSampleTimer = 0;
  let trailSampleCount = 0;
  let trailOpacity = 0;

  function resetWingTrails() {
    trailSampleTimer = 0;
    trailSampleCount = 0;
    trailOpacity = 0;
    for (let s = 0; s < wingTrails.length; s++) {
      wingTrails[s].mat.opacity = 0;
      wingTrails[s].mesh.visible = false;
    }
  }

  function hideGroundEffects() {
    contactShadowMesh.visible = false;
    contactShadowMat.opacity = 0;
    downwashMesh.visible = false;
    downwashUniforms.uIntensity.value = 0;
  }

  function applySockets(resolvedSockets) {
    if (!resolvedSockets) return;
    for (let i = 0; i < afterburners.length; i++) {
      const entry = afterburners[i];
      const sock = resolvedSockets[entry.key];
      if (sock) {
        entry.mesh.position.copy(sock.position);
      }
    }
    for (let i = 0; i < wingTrails.length; i++) {
      const tr = wingTrails[i];
      const sock = resolvedSockets[tr.socketKey];
      if (sock) {
        modelLocalToBasisOffset(sock.position, tr.basisOffset);
      }
    }
  }

  function setAfterburnersVisible(visible) {
    for (let i = 0; i < afterburners.length; i++) {
      afterburners[i].mesh.visible = visible;
    }
  }

  function updateAfterburners(show, flightTime) {
    if (show) {
      const pulse = 0.85 + Math.sin(flightTime * 40) * 0.15;
      for (let i = 0; i < afterburners.length; i++) {
        const flame = afterburners[i].mesh;
        flame.visible = true;
        flame.scale.set(1.25 * pulse, 1.25 * pulse, 2.35 * pulse);
      }
    } else {
      setAfterburnersVisible(false);
    }
  }

  function updateWingTrails(dt, state, basis, isCockpit, active) {
    const gStreak = THREE.MathUtils.smoothstep(state.gLoad, 2.2, 3.8);
    const turboStreak =
      state.turbo && state.speed > 75
        ? THREE.MathUtils.smoothstep(state.speed, 75, 115) * 0.72
        : 0;
    const targetOp = active
      ? Math.max(gStreak, turboStreak) * (isCockpit ? 0.35 : 0.62)
      : 0;
    const rate = targetOp > trailOpacity ? 9.0 : 5.5;
    trailOpacity = THREE.MathUtils.lerp(trailOpacity, targetOp, 1 - Math.exp(-rate * dt));

    if (trailOpacity <= 0.015) {
      if (trailSampleCount > 0) {
        resetWingTrails();
      }
      return;
    }

    trailSampleTimer += dt;
    const shift = trailSampleTimer >= 0.016;
    if (shift) {
      trailSampleTimer %= 0.016;
    }

    for (let s = 0; s < wingTrails.length; s++) {
      const tr = wingTrails[s];
      tmpTipPos
        .copy(state.position)
        .addScaledVector(basis.right, tr.basisOffset.right)
        .addScaledVector(basis.up, tr.basisOffset.up)
        .addScaledVector(basis.fwd, tr.basisOffset.fwd);

      if (trailSampleCount === 0) {
        for (let i = 0; i < TRAIL_POINTS; i++) {
          tr.samples[i].copy(tmpTipPos);
        }
      } else {
        if (shift) {
          for (let i = TRAIL_POINTS - 1; i >= 1; i--) {
            tr.samples[i].copy(tr.samples[i - 1]);
          }
        }
        tr.samples[0].copy(tmpTipPos);
      }

      const arr = tr.positions;
      for (let i = 0; i < TRAIL_POINTS; i++) {
        const cur = tr.samples[i];
        if (i < TRAIL_POINTS - 1) {
          tmpTrailTangent.subVectors(cur, tr.samples[i + 1]);
        } else {
          tmpTrailTangent.subVectors(tr.samples[i - 1], cur);
        }
        if (tmpTrailTangent.lengthSq() < 1e-6) {
          tmpTrailTangent.copy(basis.fwd);
        }
        tmpTrailWidthDir.crossVectors(tmpTrailTangent, basis.up);
        if (tmpTrailWidthDir.lengthSq() < 1e-6) {
          tmpTrailWidthDir.copy(basis.right);
        } else {
          tmpTrailWidthDir.normalize();
        }
        const hw = 0.11 * (1 - i / (TRAIL_POINTS - 1)) + 0.004;
        const rx = cur.x - state.position.x;
        const ry = cur.y - state.position.y;
        const rz = cur.z - state.position.z;
        const dx = tmpTrailWidthDir.x * hw;
        const dy = tmpTrailWidthDir.y * hw;
        const dz = tmpTrailWidthDir.z * hw;
        const idx = i * 6;
        arr[idx] = rx - dx;
        arr[idx + 1] = ry - dy;
        arr[idx + 2] = rz - dz;
        arr[idx + 3] = rx + dx;
        arr[idx + 4] = ry + dy;
        arr[idx + 5] = rz + dz;
      }

      tr.posAttr.needsUpdate = true;
      tr.mat.opacity = trailOpacity;
      tr.mesh.visible = true;
    }
    if (trailSampleCount === 0) {
      trailSampleCount = 1;
    }
  }

  function updateGroundEffects(dt, state, groundY, getGroundHeight, sampleGroundNormal, lair) {
    const groundAgl = Math.max(0, state.position.y - groundY);
    const aglClearance = Math.max(0, groundAgl - gearDownClearance);
    let lairOutdoorMask = 1.0;
    if (state.inLair) {
      lairOutdoorMask = 0.0;
    } else if (lair) {
      const lairDist = Math.hypot(
        state.position.x - lair.centerX,
        state.position.z - lair.centerZ
      );
      lairOutdoorMask = THREE.MathUtils.smoothstep(lairDist, 46, 66);
    }

    if (!state.crashed && lairOutdoorMask > 0.005 && aglClearance < 48) {
      sampleGroundNormal(getGroundHeight, state.position.x, state.position.z, groundSlopeNormal);
      groundSlopeQuat.setFromUnitVectors(groundEffectUp, groundSlopeNormal);
      const slopeLift = (1 - groundSlopeNormal.y) * 1.15;

      const shadowT = THREE.MathUtils.smoothstep(aglClearance, 0, 48);
      const shadowOpacity = (1 - shadowT) * 0.66 * lairOutdoorMask;
      if (shadowOpacity > 0.005) {
        contactShadowMesh.visible = true;
        contactShadowMesh.position.set(
          state.position.x,
          groundY + 0.14 + slopeLift * 0.65,
          state.position.z
        );
        groundYawQuat.setFromAxisAngle(groundEffectUp, state.yaw);
        contactShadowMesh.quaternion.copy(groundSlopeQuat).multiply(groundYawQuat);
        const sScale = 1.0 + shadowT * 0.82;
        contactShadowMesh.scale.set(sScale, 1, sScale);
        contactShadowMat.opacity = shadowOpacity;
      } else {
        contactShadowMesh.visible = false;
      }

      const rpmFactor = THREE.MathUtils.smoothstep(state.rotorRpm, 95, 320);
      const collectiveFactor =
        0.68 + 0.48 * THREE.MathUtils.clamp((state.collective + 0.35) / 1.35, 0, 1);
      const proxFactor = 1 - THREE.MathUtils.smoothstep(aglClearance, 0.0, 18.0);
      const dwIntensity = Math.min(1.0, proxFactor * rpmFactor * collectiveFactor * lairOutdoorMask);
      if (aglClearance < 18 && dwIntensity > 0.015) {
        const swirlSpeed = 0.65 + 0.85 * proxFactor * rpmFactor * collectiveFactor;
        downwashClock += dt * swirlSpeed;
        downwashUniforms.uTime.value = downwashClock;
        downwashUniforms.uIntensity.value = dwIntensity;
        downwashMesh.visible = true;
        downwashMesh.position.set(
          state.position.x,
          groundY + 0.22 + slopeLift,
          state.position.z
        );
        downwashMesh.quaternion.copy(groundSlopeQuat);
        const dScale = 0.78 + proxFactor * (0.36 + 0.14 * collectiveFactor);
        downwashMesh.scale.set(dScale, 1, dScale);
      } else {
        downwashMesh.visible = false;
        downwashUniforms.uIntensity.value = 0;
      }
    } else {
      hideGroundEffects();
    }
  }

  return {
    reset() {
      hideGroundEffects();
      downwashUniforms.uTime.value = 0;
      downwashClock = 0;
      resetWingTrails();
      setAfterburnersVisible(false);
    },
    applySockets,
    resetWingTrails,
    hideGroundEffects,
    setAfterburnersVisible,
    updateAfterburners,
    updateWingTrails,
    updateGroundEffects,
    dispose() {
      groundEffectsGroup.remove(contactShadowMesh);
      groundEffectsGroup.remove(downwashMesh);
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex.dispose();
      downwashGeo.dispose();
      downwashMat.dispose();
      flameGeo.dispose();
      for (let i = 0; i < afterburners.length; i++) {
        modelContainer.remove(afterburners[i].mesh);
        afterburners[i].mesh.material.dispose();
      }
      for (let i = 0; i < wingTrails.length; i++) {
        group.remove(wingTrails[i].mesh);
        wingTrails[i].geo.dispose();
        wingTrails[i].mat.dispose();
      }
    },
  };
}
