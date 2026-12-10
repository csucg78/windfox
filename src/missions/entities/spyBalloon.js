import * as THREE from 'three';
import { FEET_PER_WORLD_UNIT } from '../../core/constants.js';
import { disposeObject3D } from '../../core/assets.js';
import { sampleCanyonCenterX } from '../../world/terrain.js';

const CRUISE_ALT_FEET = 93500;
const CRUISE_Y = CRUISE_ALT_FEET / FEET_PER_WORLD_UNIT; // 4,500 ft above Airwolf's 89,000 ft ceiling
const MAX_HP = 380;

function createBalloonEnvelopeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#f7faff');
  grad.addColorStop(0.55, '#eef3fa');
  grad.addColorStop(1, '#d5deeb');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const gores = 16;
  const goreW = 256 / gores;
  for (let i = 0; i < gores; i++) {
    const x = i * goreW;
    ctx.fillStyle = 'rgba(120, 138, 168, 0.24)';
    ctx.fillRect(x, 0, 2, 256);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(x + 2, 0, 2, 256);
  }

  ctx.fillStyle = 'rgba(145, 160, 185, 0.22)';
  ctx.fillRect(0, 72, 256, 3);
  ctx.fillRect(0, 148, 256, 3);
  ctx.fillRect(0, 212, 256, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createSolarPanelTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0c1b3a';
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = '#142f66';
  const cols = 8;
  const rows = 4;
  const cw = 256 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
    }
  }

  ctx.strokeStyle = 'rgba(175, 212, 255, 0.42)';
  ctx.lineWidth = 1;
  for (let c = 0; c < cols; c++) {
    const x = c * cw + cw * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }

  ctx.strokeStyle = '#9aa8b8';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 124);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPayloadMarkingTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#c8cdd4';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#c62828';
  ctx.fillRect(0, 12, 256, 26);

  ctx.fillStyle = '#ffca28';
  ctx.beginPath();
  const cx = 36;
  const cy = 25;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 9 : 4;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1b222c';
  ctx.font = 'bold 16px monospace';
  ctx.fillText('MET-09 // HIGH ALT', 58, 30);

  ctx.strokeStyle = '#6f7987';
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 48, 232, 68);
  ctx.fillStyle = '#2b3340';
  ctx.fillRect(20, 56, 92, 52);
  ctx.fillStyle = '#ffd54f';
  ctx.font = 'bold 13px monospace';
  ctx.fillText('SIGINT BUS', 124, 78);
  ctx.fillStyle = '#c62828';
  ctx.fillText('NO STEP', 124, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Stratospheric surveillance balloon entity for Mission 02 ("SKY DRIFTER").
 */
export function createSpyBalloon(parentGroup, getGroundHeight) {
  const root = new THREE.Group();
  root.name = 'Enemy_SpyBalloon';
  root.visible = false;
  parentGroup.add(root);

  const envelopeGroup = new THREE.Group();
  root.add(envelopeGroup);

  const envelopeTex = createBalloonEnvelopeTexture();
  const lathePts = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let r;
    if (t < 0.22) {
      const u = t / 0.22;
      r = 1.6 + Math.pow(u, 1.35) * 10.2;
    } else {
      const u = (t - 0.22) / 0.78;
      r = 11.8 + Math.sin(u * Math.PI) * 7.8;
      if (t > 0.85) {
        const cap = (t - 0.85) / 0.15;
        r *= Math.cos(cap * Math.PI * 0.5);
      }
    }
    const y = 12 + t * 44;
    lathePts.push(new THREE.Vector2(Math.max(0.05, r), y));
  }
  const envelopeGeo = new THREE.LatheGeometry(lathePts, 28);
  const envelopeMat = new THREE.MeshStandardMaterial({
    map: envelopeTex,
    color: 0xffffff,
    emissive: 0x3a4864,
    emissiveIntensity: 0.35,
    roughness: 0.42,
    metalness: 0.06,
  });
  envelopeGroup.add(new THREE.Mesh(envelopeGeo, envelopeMat));

  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x454e5c,
    roughness: 0.5,
    metalness: 0.6,
  });
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 1.7, 1.4, 14), collarMat);
  collar.position.y = 12.2;
  envelopeGroup.add(collar);

  const apexCap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 0.8, 14), collarMat);
  apexCap.position.y = 56.0;
  envelopeGroup.add(apexCap);

  const cableMat = new THREE.MeshBasicMaterial({ color: 0xb8c4d4 });
  const cableOffsets = [
    [-3.8, -1.6],
    [3.8, -1.6],
    [-3.8, 1.6],
    [3.8, 1.6],
  ];
  const upVec = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < cableOffsets.length; i++) {
    const [cx, cz] = cableOffsets[i];
    const start = new THREE.Vector3(cx * 0.36, 11.8, cz * 0.36);
    const end = new THREE.Vector3(cx, 1.2, cz);
    const len = start.distanceTo(end);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 5), cableMat);
    cable.position.copy(start).add(end).multiplyScalar(0.5);
    cable.quaternion.setFromUnitVectors(upVec, end.clone().sub(start).normalize());
    envelopeGroup.add(cable);
  }

  const payloadGroup = new THREE.Group();
  root.add(payloadGroup);

  const trussMat = new THREE.MeshStandardMaterial({
    color: 0xa4aebc,
    roughness: 0.42,
    metalness: 0.72,
  });
  const busTex = createPayloadMarkingTexture();
  const busMat = new THREE.MeshStandardMaterial({
    map: busTex,
    roughness: 0.45,
    metalness: 0.42,
  });
  const solarTex = createSolarPanelTexture();
  const solarMat = new THREE.MeshStandardMaterial({
    map: solarTex,
    emissive: 0x0b1f48,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.65,
  });

  const mainBoom = new THREE.Mesh(new THREE.BoxGeometry(22.0, 0.65, 0.65), trussMat);
  mainBoom.position.y = 0.6;
  payloadGroup.add(mainBoom);

  const crossBoom = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 6.4), trussMat);
  crossBoom.position.y = 0.6;
  payloadGroup.add(crossBoom);

  const centralBus = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.4, 3.2), busMat);
  centralBus.position.y = -0.3;
  payloadGroup.add(centralBus);

  const wingGeo = new THREE.BoxGeometry(8.4, 0.18, 3.8);
  const leftWing = new THREE.Mesh(wingGeo, solarMat);
  leftWing.position.set(-7.6, 0.7, 0);
  leftWing.rotation.x = 0.28;
  payloadGroup.add(leftWing);

  const rightWing = new THREE.Mesh(wingGeo, solarMat);
  rightWing.position.set(7.6, 0.7, 0);
  rightWing.rotation.x = 0.28;
  payloadGroup.add(rightWing);

  const dishPivot = new THREE.Group();
  dishPivot.position.set(0, -1.9, 0);
  payloadGroup.add(dishPivot);

  const dishGeo = new THREE.SphereGeometry(1.85, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42);
  const dishMat = new THREE.MeshStandardMaterial({
    color: 0xdce2ea,
    roughness: 0.35,
    metalness: 0.55,
    side: THREE.DoubleSide,
  });
  const dishMesh = new THREE.Mesh(dishGeo, dishMat);
  dishMesh.rotation.x = Math.PI * 0.65;
  dishPivot.add(dishMesh);

  const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.3, 8), collarMat);
  feedHorn.position.set(0, -0.5, 0.7);
  feedHorn.rotation.x = 0.65;
  dishPivot.add(feedHorn);

  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
  const strobeBulb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), strobeMat);
  strobeBulb.position.set(0, 2.0, 0);
  payloadGroup.add(strobeBulb);

  const strobeHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff4030,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const strobeHalo = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 10), strobeHaloMat);
  strobeHalo.position.set(0, 2.0, 0);
  payloadGroup.add(strobeHalo);

  const chuteGroup = new THREE.Group();
  chuteGroup.visible = false;
  payloadGroup.add(chuteGroup);

  const chuteMat = new THREE.MeshStandardMaterial({
    color: 0xff6b2b,
    emissive: 0x441600,
    emissiveIntensity: 0.3,
    roughness: 0.75,
    side: THREE.DoubleSide,
  });
  const chuteCanopy = new THREE.Mesh(
    new THREE.SphereGeometry(5.5, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    chuteMat
  );
  chuteCanopy.position.y = 11.5;
  chuteGroup.add(chuteCanopy);

  const chuteLineGeo = new THREE.CylinderGeometry(0.05, 0.05, 11.5, 4);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const line = new THREE.Mesh(chuteLineGeo, cableMat);
    line.position.set(Math.cos(a) * 2.4, 6.0, Math.sin(a) * 2.4);
    line.rotation.z = -Math.cos(a) * 0.24;
    line.rotation.x = Math.sin(a) * 0.24;
    chuteGroup.add(line);
  }

  const crashSiteZ = -1140;
  const crashSiteX = sampleCanyonCenterX(crashSiteZ);

  const state = {
    id: 'BALLOON-01',
    kind: 'balloon',
    convoyId: 'BALLOON',
    isAA: false,
    isBalloon: true,
    hitRadius: 20,
    targetYOffset: 14,
    position: new THREE.Vector3(-120, CRUISE_Y, -560),
    crashSite: new THREE.Vector3(crashSiteX, 0, crashSiteZ),
    hp: MAX_HP,
    maxHp: MAX_HP,
    destroyed: false,
    falling: false,
    crashedOnGround: false,
    fallVelocity: new THREE.Vector3(),
    smokeTimer: 0,
    age: 0,
    mesh: root,
  };

  function reset() {
    state.hp = MAX_HP;
    state.destroyed = false;
    state.falling = false;
    state.crashedOnGround = false;
    state.age = 0;
    state.smokeTimer = 0;

    state.position.set(-110, CRUISE_Y, -720);
    const groundAtCrash = getGroundHeight(crashSiteX, crashSiteZ);
    state.crashSite.set(crashSiteX, groundAtCrash, crashSiteZ);

    root.position.copy(state.position);
    root.rotation.set(0, 0, 0);
    envelopeGroup.visible = true;
    payloadGroup.visible = true;
    payloadGroup.rotation.set(0, 0, 0);
    chuteGroup.visible = false;
    busMat.color.setHex(0xffffff);
    solarMat.color.setHex(0xffffff);
    trussMat.color.setHex(0xa4aebc);
  }

  function setVisible(visible) {
    root.visible = Boolean(visible);
  }

  function markDestroyed() {
    if (state.destroyed) return;
    state.destroyed = true;
    state.falling = true;
    state.crashedOnGround = false;
    envelopeGroup.visible = false;
    chuteGroup.visible = true;

    busMat.color.setHex(0x3a3230);
    solarMat.color.setHex(0x282d38);
    trussMat.color.setHex(0x403b38);

    const fallDuration = 28.0;
    const groundY = getGroundHeight(state.crashSite.x, state.crashSite.z);
    state.crashSite.y = groundY;
    state.fallVelocity.set(
      (state.crashSite.x - state.position.x) / fallDuration,
      (groundY - state.position.y) / fallDuration,
      (state.crashSite.z - state.position.z) / fallDuration
    );
  }

  function update(dt) {
    if (!root.visible) return;
    state.age += dt;

    dishPivot.rotation.y += dt * (state.destroyed ? 0.25 : 1.35);
    const pulse = 0.5 + 0.5 * Math.sin(state.age * (state.destroyed ? 12.0 : 5.2));
    strobeMat.color.setHex(pulse > 0.55 ? 0xff2b2b : 0x551010);
    strobeHaloMat.opacity = pulse > 0.55 ? 0.62 : 0.08;
    strobeHalo.scale.setScalar(0.85 + pulse * 0.55);

    if (!state.destroyed) {
      state.position.x += 2.6 * dt;
      state.position.z -= 1.4 * dt;
      if (state.position.x > 650) state.position.x = -450;
      if (state.position.z < -1350) state.position.z = -520;

      const bobY = Math.sin(state.age * 0.7) * 2.2;
      root.position.set(state.position.x, state.position.y + bobY, state.position.z);
      root.rotation.z = Math.sin(state.age * 0.55) * 0.04;
      root.rotation.x = Math.cos(state.age * 0.42) * 0.03;
    } else if (state.falling && !state.crashedOnGround) {
      state.position.addScaledVector(state.fallVelocity, dt);
      const groundY = getGroundHeight(state.position.x, state.position.z) + 1.1;
      if (state.position.y <= groundY) {
        state.position.y = groundY;
        state.falling = false;
        state.crashedOnGround = true;
        chuteGroup.visible = false;
        payloadGroup.rotation.set(0.28, state.age, -0.35);
      } else {
        payloadGroup.rotation.y += dt * 1.1;
        payloadGroup.rotation.z = Math.sin(state.age * 2.6) * 0.22;
      }
      root.position.copy(state.position);
      root.rotation.set(0, 0, 0);
    }
  }

  function dispose() {
    parentGroup.remove(root);
    disposeObject3D(root, {
      disposeGeometries: true,
      disposeMaterials: true,
      disposeTextures: true,
    });
  }

  reset();

  return {
    state,
    reset,
    setVisible,
    markDestroyed,
    update,
    dispose,
  };
}
