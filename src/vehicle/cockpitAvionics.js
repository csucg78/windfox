import * as THREE from 'three';
import { TURBO_SPEED_MPS } from '../core/constants.js';
import { AIRWOLF_MODEL_SPEC } from './airwolfModelSpec.js';

const PITCH_DASH_PATTERN = [4, 3];
const EMPTY_DASH_PATTERN = [];
const POD_BAR_VALS = new Float32Array(6);

function createCrtTexture(width, height, drawFn, { dynamic = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (dynamic) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
  }
  return tex;
}

function drawPodCrt(ctx, w, h, state) {
  const isAcro = state.flightMode === 'acro' || state.acroActive;
  const isTurbo = state.turbo;
  const primaryCol = isTurbo ? '#ffb84d' : isAcro ? '#63f5ff' : '#4dff91';

  ctx.fillStyle = '#050a0d';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = isTurbo ? '#9e6a1e' : isAcro ? '#2a7c8a' : '#2d8a55';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  const vx = 18;
  const vy = 16;
  const vw = 154;
  const vh = h - 32;
  const vcx = vx + vw * 0.5;
  const vcy = vy + vh * 0.5;

  ctx.save();
  ctx.beginPath();
  ctx.rect(vx, vy, vw, vh);
  ctx.clip();

  ctx.fillStyle = '#03140b';
  ctx.fillRect(vx, vy, vw, vh);

  ctx.save();
  ctx.translate(vcx, vcy);
  ctx.rotate(state.roll);
  ctx.translate(0, THREE.MathUtils.clamp(state.pitch * 36, -34, 34));

  ctx.fillStyle = state.inverted ? '#1c0b09' : '#042214';
  ctx.fillRect(-140, -140, 280, 140);
  ctx.fillStyle = '#1b1307';
  ctx.fillRect(-140, 0, 280, 140);

  ctx.strokeStyle = primaryCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-110, 0);
  ctx.lineTo(110, 0);
  ctx.stroke();

  ctx.lineWidth = 1.4;
  for (let deg = 15; deg <= 45; deg += 15) {
    const py = ((deg * Math.PI) / 180) * 36;
    const rw = deg === 30 ? 28 : 18;
    ctx.strokeStyle = primaryCol;
    ctx.beginPath();
    ctx.moveTo(-rw, -py);
    ctx.lineTo(rw, -py);
    ctx.stroke();

    ctx.strokeStyle = '#ffb84d';
    ctx.setLineDash(PITCH_DASH_PATTERN);
    ctx.beginPath();
    ctx.moveTo(-rw, py);
    ctx.lineTo(rw, py);
    ctx.stroke();
    ctx.setLineDash(EMPTY_DASH_PATTERN);
  }
  ctx.restore();

  ctx.strokeStyle = '#ffb84d';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(vcx - 22, vcy);
  ctx.lineTo(vcx - 7, vcy);
  ctx.lineTo(vcx, vcy + 5);
  ctx.lineTo(vcx + 7, vcy);
  ctx.lineTo(vcx + 22, vcy);
  ctx.stroke();

  if (state.inverted) {
    ctx.fillStyle = '#ff574d';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('INV', vx + 6, vy + 14);
  }
  ctx.restore();

  ctx.strokeStyle = primaryCol;
  ctx.lineWidth = 2;
  ctx.strokeRect(vx, vy, vw, vh);

  ctx.fillStyle = isAcro ? '#ffb84d' : '#4dff91';
  ctx.font = 'bold 14px monospace';
  ctx.fillText(state.flightMode === 'acro' ? 'MODE: ACRO' : 'MODE: SAS ', 190, 38);

  ctx.fillStyle = isTurbo ? '#ff9b3d' : state.acroActive ? '#63f5ff' : '#8efcc0';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(
    isTurbo ? 'TURBOJET BURN' : state.acroActive ? '6-DOF UNLOCK' : 'BELL 222A NAV',
    190,
    64
  );

  const gVal = THREE.MathUtils.clamp(state.gLoad, -2.5, 6.0);
  const highG = gVal >= 3.0 || gVal <= -0.4;
  ctx.fillStyle = highG ? '#ff6b57' : '#8efcc0';
  ctx.font = 'bold 12px monospace';
  const gSign = gVal >= 0 ? '+' : '';
  ctx.fillText(`G ${gSign}${gVal.toFixed(1)} · ${Math.round(state.rotorRpm)} RPM`, 190, 92);

  const gNorm = THREE.MathUtils.clamp((gVal + 1.0) / 5.5, 0.08, 1);
  const spdNorm = THREE.MathUtils.clamp(state.speed / TURBO_SPEED_MPS, 0.06, 1);
  const rpmNorm = THREE.MathUtils.clamp(state.rotorRpm / 360, 0.05, 1);
  const fuelNorm = THREE.MathUtils.clamp(state.turboFuel, 0.04, 1);
  const vsiNorm = THREE.MathUtils.clamp(0.5 + state.vsiMps / 45, 0.06, 1);
  const acroNorm = state.acroActive ? 1.0 : 0.35;
  POD_BAR_VALS[0] = gNorm;
  POD_BAR_VALS[1] = spdNorm;
  POD_BAR_VALS[2] = fuelNorm;
  POD_BAR_VALS[3] = rpmNorm;
  POD_BAR_VALS[4] = vsiNorm;
  POD_BAR_VALS[5] = acroNorm;
  for (let i = 0; i < 6; i++) {
    const bx = 368 + i * 20;
    const maxH = 72;
    const barH = Math.round(maxH * POD_BAR_VALS[i]);
    ctx.fillStyle = 'rgba(77, 255, 145, 0.14)';
    ctx.fillRect(bx, 28, 12, maxH);
    ctx.fillStyle = i === 0 && highG ? '#ff6b57' : i < 4 ? primaryCol : '#ffb84d';
    ctx.fillRect(bx, 28 + (maxH - barH), 12, barH);
  }
}

/**
 * Builds the 1980s CRT avionics faceplates, cockpit interior lighting, and
 * pilot eye anchor mounted inside Airwolf's Blender cockpit.
 * Positions and dimensions are driven by `modelSpec` and can be overridden at
 * load time by Blender `Socket_Cockpit_*` Empty nodes via `applySockets()`.
 */
export function createCockpitAvionics(modelContainer, initialState, modelSpec = AIRWOLF_MODEL_SPEC) {
  const cockpitCfg = modelSpec.cockpit || AIRWOLF_MODEL_SPEC.cockpit;
  const socketCfg = modelSpec.sockets || AIRWOLF_MODEL_SPEC.sockets;
  const lightCfg = cockpitCfg.light || AIRWOLF_MODEL_SPEC.cockpit.light;
  const panelsCfg = cockpitCfg.panels || AIRWOLF_MODEL_SPEC.cockpit.panels;
  const panelsEnabled = cockpitCfg.proceduralPanelsEnabled !== false;

  const eyePos = socketCfg.cockpitEye?.position || [-0.36, 1.5, 3.86];
  const cockpitEyeAnchor = new THREE.Object3D();
  cockpitEyeAnchor.position.set(eyePos[0], eyePos[1], eyePos[2]);
  modelContainer.add(cockpitEyeAnchor);

  const lightPos = socketCfg.cockpitLight?.position || [0, 1.62, 3.95];
  const lightIntensity = lightCfg.intensity ?? 1.8;
  const cockpitLight = new THREE.PointLight(
    lightCfg.color ?? 0x9ec4b8,
    0,
    lightCfg.distance ?? 3.2
  );
  cockpitLight.position.set(lightPos[0], lightPos[1], lightPos[2]);
  modelContainer.add(cockpitLight);

  const overlay = new THREE.Group();
  let podCtx = null;
  let podCrtTimer = 0;
  let mainDashMesh = null;
  let podMesh = null;
  let consolePivot = null;
  const disposables = [];

  if (panelsEnabled) {
    const mainDashTex = createCrtTexture(512, 160, (ctx, w, h) => {
      ctx.fillStyle = '#070b0f';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1d2a33';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, w - 8, h - 8);

      ctx.fillStyle = '#03120a';
      ctx.fillRect(14, 12, 152, 110);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 12, 152, 110);
      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('TACAN // HORIZON', 22, 26);
      const rcx = 90;
      const rcy = 72;
      ctx.strokeStyle = 'rgba(77, 255, 145, 0.35)';
      ctx.lineWidth = 1;
      for (const r of [14, 28, 40]) {
        ctx.beginPath();
        ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = '#4dff91';
      ctx.beginPath();
      ctx.moveTo(28, rcy);
      ctx.lineTo(152, rcy);
      ctx.moveTo(rcx, 34);
      ctx.lineTo(rcx, 112);
      ctx.stroke();
      ctx.strokeStyle = '#ffb84d';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(18, 108);
      ctx.lineTo(52, 86);
      ctx.lineTo(90, 96);
      ctx.lineTo(126, 78);
      ctx.lineTo(160, 104);
      ctx.stroke();

      const gauges = [
        [218, 44, 'AI'],
        [286, 44, 'HSI'],
        [218, 98, 'TORQ'],
        [286, 98, 'VSI'],
      ];
      for (const [gx, gy, lbl] of gauges) {
        ctx.fillStyle = '#060a0d';
        ctx.beginPath();
        ctx.arc(gx, gy, 21, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#3c4f5c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#4dff91';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + 11, gy - 9);
        ctx.stroke();
        ctx.fillStyle = '#a8ffd0';
        ctx.font = '8px monospace';
        ctx.fillText(lbl, gx - 10, gy + 14);
      }

      ctx.fillStyle = '#03120a';
      ctx.fillRect(344, 12, 154, 110);
      ctx.strokeStyle = '#2d8a55';
      ctx.lineWidth = 2;
      ctx.strokeRect(344, 12, 154, 110);
      ctx.fillStyle = '#4dff91';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('TURBO // SYS MON', 352, 26);
      const labels = ['N1', 'N2', 'EGT', 'RPM', 'J1', 'J2'];
      const vals = [0.78, 0.8, 0.56, 0.9, 0.48, 0.49];
      for (let i = 0; i < labels.length; i++) {
        const bx = 354 + i * 22;
        const barH = 56;
        const fillH = Math.round(barH * vals[i]);
        ctx.fillStyle = 'rgba(77, 255, 145, 0.14)';
        ctx.fillRect(bx, 34, 13, barH);
        ctx.fillStyle = i >= 4 ? '#ffb84d' : '#4dff91';
        ctx.fillRect(bx, 34 + (barH - fillH), 13, fillH);
        ctx.fillStyle = '#8efcc0';
        ctx.font = '9px monospace';
        ctx.fillText(labels[i], bx, 102);
      }
      ctx.fillStyle = '#4dff91';
      ctx.font = '9px monospace';
      ctx.fillText('MACH-1 READY', 354, 116);

      const leds = [
        ['MASTER', '#ffb84d'],
        ['ROTOR', '#4dff91'],
        ['HYD OK', '#4dff91'],
        ['GEN 1/2', '#4dff91'],
        ['ADF', '#4dff91'],
        ['TURBO', '#ff6b57'],
      ];
      leds.forEach(([txt, col], idx) => {
        const lx = 18 + idx * 80;
        ctx.fillStyle = '#04080a';
        ctx.fillRect(lx, 132, 70, 18);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(lx, 132, 70, 18);
        ctx.fillStyle = col;
        ctx.font = 'bold 9px monospace';
        ctx.fillText(txt, lx + 10, 144);
      });
    });

    const dashSize = panelsCfg.mainDash || { width: 1.16, height: 0.29 };
    const mainDashGeo = new THREE.PlaneGeometry(dashSize.width, dashSize.height);
    const mainDashMat = new THREE.MeshStandardMaterial({
      map: mainDashTex,
      emissiveMap: mainDashTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.32,
      metalness: 0.15,
    });
    mainDashMesh = new THREE.Mesh(mainDashGeo, mainDashMat);
    const dashPos = socketCfg.cockpitMainDash?.position || [0, 1.0, 4.532];
    const dashRot = socketCfg.cockpitMainDash?.rotation || [0, Math.PI, 0];
    mainDashMesh.position.set(dashPos[0], dashPos[1], dashPos[2]);
    mainDashMesh.rotation.set(dashRot[0], dashRot[1], dashRot[2]);
    overlay.add(mainDashMesh);

    const podTex = createCrtTexture(
      512,
      128,
      (ctx, w, h) => {
        podCtx = ctx;
        drawPodCrt(ctx, w, h, initialState);
      },
      { dynamic: true }
    );

    const podSize = panelsCfg.podCrt || { width: 0.52, height: 0.115 };
    const podGeo = new THREE.PlaneGeometry(podSize.width, podSize.height);
    const podMat = new THREE.MeshStandardMaterial({
      map: podTex,
      emissiveMap: podTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.3,
      metalness: 0.15,
    });
    podMesh = new THREE.Mesh(podGeo, podMat);
    const podPos = socketCfg.cockpitPodCrt?.position || [0, 1.21, 4.462];
    const podRot = socketCfg.cockpitPodCrt?.rotation || [0, Math.PI, 0];
    podMesh.position.set(podPos[0], podPos[1], podPos[2]);
    podMesh.rotation.set(podRot[0], podRot[1], podRot[2]);
    overlay.add(podMesh);

    const consoleTex = createCrtTexture(128, 384, (ctx, w, h) => {
      ctx.fillStyle = '#070a0e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#24323d';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, w - 8, h - 8);

      for (let row = 0; row < 12; row++) {
        const y = 16 + row * 29;
        ctx.fillStyle = '#03110a';
        ctx.fillRect(14, y, w - 28, 20);
        ctx.strokeStyle = row % 4 === 0 ? '#ffb84d' : '#2d8a55';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(14, y, w - 28, 20);
        for (let col = 0; col < 4; col++) {
          ctx.fillStyle = row % 3 === 0 && col === 0 ? '#ffb84d' : '#4dff91';
          ctx.fillRect(20 + col * 22, y + 6, 14, 8);
        }
      }
    });

    const consoleSize = panelsCfg.console || { width: 0.2, height: 0.96 };
    const consoleGeo = new THREE.PlaneGeometry(consoleSize.width, consoleSize.height);
    const consoleMat = new THREE.MeshStandardMaterial({
      map: consoleTex,
      emissiveMap: consoleTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.72,
      roughness: 0.38,
      metalness: 0.2,
    });
    consolePivot = new THREE.Group();
    const consolePos = socketCfg.cockpitConsole?.position || [0, 0.946, 4.14];
    const consoleRot = socketCfg.cockpitConsole?.rotation || [0, Math.PI, 0];
    consolePivot.position.set(consolePos[0], consolePos[1], consolePos[2]);
    consolePivot.rotation.set(consoleRot[0], consoleRot[1], consoleRot[2]);
    const consoleMesh = new THREE.Mesh(consoleGeo, consoleMat);
    consoleMesh.rotation.x = -Math.PI / 2;
    consolePivot.add(consoleMesh);
    overlay.add(consolePivot);

    disposables.push(
      mainDashGeo,
      mainDashMat,
      mainDashTex,
      podGeo,
      podMat,
      podTex,
      consoleGeo,
      consoleMat,
      consoleTex
    );
    overlay.userData.podTex = podTex;
  }

  modelContainer.add(overlay);

  function applySockets(resolvedSockets) {
    if (!resolvedSockets) return;
    if (resolvedSockets.cockpitEye) {
      cockpitEyeAnchor.position.copy(resolvedSockets.cockpitEye.position);
    }
    if (resolvedSockets.cockpitLight) {
      cockpitLight.position.copy(resolvedSockets.cockpitLight.position);
    }
    if (mainDashMesh && resolvedSockets.cockpitMainDash) {
      mainDashMesh.position.copy(resolvedSockets.cockpitMainDash.position);
      mainDashMesh.quaternion.copy(resolvedSockets.cockpitMainDash.quaternion);
    }
    if (podMesh && resolvedSockets.cockpitPodCrt) {
      podMesh.position.copy(resolvedSockets.cockpitPodCrt.position);
      podMesh.quaternion.copy(resolvedSockets.cockpitPodCrt.quaternion);
    }
    if (consolePivot && resolvedSockets.cockpitConsole) {
      consolePivot.position.copy(resolvedSockets.cockpitConsole.position);
      consolePivot.quaternion.copy(resolvedSockets.cockpitConsole.quaternion);
    }
  }

  let lastPodKey = '';
  function computePodKey(s) {
    return (
      `${s.flightMode}|${s.acroActive ? 1 : 0}|${s.turbo ? 1 : 0}|${s.inverted ? 1 : 0}|` +
      `${Math.round(s.roll * 50)}|${Math.round(s.pitch * 50)}|` +
      `${Math.round(s.gLoad * 10)}|${Math.round(s.rotorRpm)}|` +
      `${Math.round(s.speed * 0.5)}|${Math.round(s.turboFuel * 50)}|${Math.round(s.vsiMps)}`
    );
  }

  return {
    eyeAnchor: cockpitEyeAnchor,
    applySockets,
    setCockpitLightActive(active) {
      cockpitLight.intensity = active ? lightIntensity : 0;
    },
    forceRedraw(state) {
      podCrtTimer = 0;
      const podTex = overlay.userData.podTex;
      if (podCtx && podTex) {
        lastPodKey = computePodKey(state);
        drawPodCrt(podCtx, 512, 128, state);
        podTex.needsUpdate = true;
      }
    },
    update(dt, state, isCockpit) {
      const podTex = overlay.userData.podTex;
      if (!isCockpit || !podCtx || !podTex) return;
      podCrtTimer += dt;
      if (podCrtTimer >= 0.05) {
        podCrtTimer %= 0.05;
        const key = computePodKey(state);
        if (key !== lastPodKey) {
          lastPodKey = key;
          drawPodCrt(podCtx, 512, 128, state);
          podTex.needsUpdate = true;
        }
      }
    },
    dispose() {
      modelContainer.remove(overlay);
      modelContainer.remove(cockpitLight);
      modelContainer.remove(cockpitEyeAnchor);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
      disposables.length = 0;
    },
  };
}
