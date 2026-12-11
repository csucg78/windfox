import * as THREE from 'three';
import { patchAerialFogShader } from './aerialFog.js';
import { hash2D, smoothstep } from './worldUtils.js';

function createChevronSignTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#d9a41a';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#1d1e20';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);

  // Crisp highway black chevron arrow pointing inward along curve
  ctx.fillStyle = '#181a1c';
  ctx.beginPath();
  ctx.moveTo(14, 12);
  ctx.lineTo(32, 12);
  ctx.lineTo(50, 32);
  ctx.lineTo(32, 52);
  ctx.lineTo(14, 52);
  ctx.lineTo(32, 32);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createDirtDrivewayTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);

  // Feathered earthy gravel base (transparent alpha shoulders -> solid wheel track center)
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = px / size; // 0..1 across width
      const edgeFade = smoothstep(0.02, 0.24, u) * (1 - smoothstep(0.76, 0.98, u));
      const rut =
        Math.exp(-Math.pow((u - 0.34) / 0.11, 2)) + Math.exp(-Math.pow((u - 0.66) / 0.11, 2));
      const grit = (hash2D(px * 1.7, py * 2.3) - 0.5) * 32;

      const r = 132 - rut * 22 + grit;
      const g = 108 - rut * 20 + grit * 0.9;
      const b = 78 - rut * 16 + grit * 0.75;

      const idx = (py * size + px) * 4;
      d[idx] = Math.min(255, Math.max(0, Math.round(r)));
      d[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      d[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      d[idx + 3] = Math.min(255, Math.max(0, Math.round(edgeFade * (215 + grit * 0.4))));
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds environmental storytelling details for Lake Hemet:
 * - Scenic highway guardrails, timber mileposts, and yellow curve chevrons
 * - Alpha-feathered gravel driveway connecting the highway to Hawke's clearing/cabin
 * - Lakeside reeds/cattails & sun-bleached driftwood logs along the water's edge
 * - Animated soaring Bald Eagle circling Lake Hemet & Hawke's cabin
 */
export function buildLakeDetails(
  scene,
  aerialFogUniforms,
  {
    sampleLakeMeshHeight,
    sampleLakeRoadXZ,
    lakeRoadLen,
    lakeCenterX,
    lakeCenterZ,
    cabinX,
    cabinZ,
    clearingX,
    clearingZ,
  }
) {
  const detailsRoot = new THREE.Group();
  detailsRoot.name = 'Lake_Hemet_Details';
  scene.add(detailsRoot);

  const disposables = [];
  const track = (item) => {
    disposables.push(item);
    return item;
  };
  const patchMat = (mat, key) => {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      patchAerialFogShader(shader, aerialFogUniforms);
    };
    return mat;
  };

  const dummy = new THREE.Object3D();

  // --- 1. Closest Road Point & Feathered Gravel Driveway Spur to Hawke's Yard ---
  const pt = { x: 0, z: 0 };
  const nextPt = { x: 0, z: 0 };
  const prevPt = { x: 0, z: 0 };

  let drivewayS = 0;
  let bestDriveDistSq = Infinity;
  const searchSteps = 180;
  for (let i = 0; i < searchSteps; i++) {
    const s = (i / searchSteps) * lakeRoadLen;
    sampleLakeRoadXZ(s, pt);
    const dSq = (pt.x - clearingX) ** 2 + (pt.z - clearingZ) ** 2;
    if (dSq < bestDriveDistSq) {
      bestDriveDistSq = dSq;
      drivewayS = s;
    }
  }
  const roadJoinPt = { x: 0, z: 0 };
  sampleLakeRoadXZ(drivewayS, roadJoinPt);

  // Curve spur from highway shoulder into clearing between landing pad & cabin
  const driveEndX = clearingX - 10;
  const driveEndZ = clearingZ - 8;
  const driveMidX = (roadJoinPt.x + driveEndX) * 0.5 + 4;
  const driveMidZ = (roadJoinPt.z + driveEndZ) * 0.5 + 5;

  const driveSegs = 26;
  const driveHalfW = 2.2;
  const dPos = new Float32Array((driveSegs + 1) * 6);
  const dUvs = new Float32Array((driveSegs + 1) * 4);
  const dIndices = [];

  const evalDriveway = (u, out) => {
    const inv = 1 - u;
    out.x = inv * inv * roadJoinPt.x + 2 * inv * u * driveMidX + u * u * driveEndX;
    out.z = inv * inv * roadJoinPt.z + 2 * inv * u * driveMidZ + u * u * driveEndZ;
  };

  for (let i = 0; i <= driveSegs; i++) {
    const u = i / driveSegs;
    evalDriveway(u, pt);
    evalDriveway(Math.min(1, u + 0.03), nextPt);
    if (u >= 0.97) {
      evalDriveway(u - 0.03, prevPt);
      nextPt.x = pt.x + (pt.x - prevPt.x);
      nextPt.z = pt.z + (pt.z - prevPt.z);
    }

    const fx = nextPt.x - pt.x;
    const fz = nextPt.z - pt.z;
    const len = Math.hypot(fx, fz) || 1;
    const rx = -fz / len;
    const rz = fx / len;

    const lx = pt.x - rx * driveHalfW;
    const lz = pt.z - rz * driveHalfW;
    const rxPos = pt.x + rx * driveHalfW;
    const rzPos = pt.z + rz * driveHalfW;

    const base = i * 6;
    dPos[base] = lx;
    dPos[base + 1] = sampleLakeMeshHeight(lx, lz) + 0.09;
    dPos[base + 2] = lz;
    dPos[base + 3] = rxPos;
    dPos[base + 4] = sampleLakeMeshHeight(rxPos, rzPos) + 0.09;
    dPos[base + 5] = rzPos;

    const uvBase = i * 4;
    dUvs[uvBase] = 0;
    dUvs[uvBase + 1] = u * 8;
    dUvs[uvBase + 2] = 1;
    dUvs[uvBase + 3] = u * 8;

    if (i < driveSegs) {
      const a = i * 2;
      dIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const driveGeo = track(new THREE.BufferGeometry());
  driveGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  driveGeo.setAttribute('uv', new THREE.BufferAttribute(dUvs, 2));
  driveGeo.setIndex(dIndices);
  driveGeo.computeVertexNormals();

  const driveTex = track(createDirtDrivewayTexture());
  const driveMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: driveTex,
        transparent: true,
        depthWrite: false,
        roughness: 0.95,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    ),
    'lake-driveway-v1'
  );
  const driveMesh = new THREE.Mesh(driveGeo, driveMat);
  driveMesh.receiveShadow = true;
  driveMesh.matrixAutoUpdate = false;
  driveMesh.updateMatrix();
  detailsRoot.add(driveMesh);

  // --- 2. Lakeside Highway Guardrails, Timber Mileposts & Curve Chevrons ---
  const stepMeters = 5.2;
  const roadSteps = Math.floor(lakeRoadLen / stepMeters);
  const railPostMatrices = [];
  const railBeamMatrices = [];
  const chevronMatrices = [];
  const milepostMatrices = [];
  let lastChevronS = -999;

  for (let i = 0; i < roadSteps; i++) {
    const s = i * stepMeters;
    sampleLakeRoadXZ(s, pt);
    sampleLakeRoadXZ(s + stepMeters, nextPt);
    sampleLakeRoadXZ(s - stepMeters, prevPt);

    // Leave clean opening for Hawke's driveway
    if (Math.hypot(pt.x - roadJoinPt.x, pt.z - roadJoinPt.z) < 12.5) continue;

    const fx = nextPt.x - pt.x;
    const fz = nextPt.z - pt.z;
    const fLen = Math.hypot(fx, fz) || 1;
    const dirX = fx / fLen;
    const dirZ = fz / fLen;

    const px = pt.x - prevPt.x;
    const pz = pt.z - prevPt.z;
    const pLen = Math.hypot(px, pz) || 1;
    const prevDirX = px / pLen;
    const prevDirZ = pz / pLen;

    const turnCross = prevDirX * dirZ - prevDirZ * dirX;

    // Right perpendicular & inward lakeside orientation
    let lakeSideX = -dirZ;
    let lakeSideZ = dirX;
    const toLakeX = lakeCenterX - pt.x;
    const toLakeZ = lakeCenterZ - pt.z;
    if (lakeSideX * toLakeX + lakeSideZ * toLakeZ < 0) {
      lakeSideX = -lakeSideX;
      lakeSideZ = -lakeSideZ;
    }

    // Place lakeside guardrails on banked / winding stretches
    const onScenicGuardSection = Math.abs(turnCross) > 0.012 || (i % 14 >= 2 && i % 14 <= 8);
    if (onScenicGuardSection) {
      const gx = pt.x + lakeSideX * 6.0;
      const gz = pt.z + lakeSideZ * 6.0;
      const gy = sampleLakeMeshHeight(gx, gz);
      const yaw = Math.atan2(dirX, dirZ);

      dummy.position.set(gx, gy + 0.42, gz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      railPostMatrices.push(dummy.matrix.clone());

      // Beam spans toward next post
      const nGx = nextPt.x + lakeSideX * 6.0;
      const nGz = nextPt.z + lakeSideZ * 6.0;
      const nGy = sampleLakeMeshHeight(nGx, nGz);
      const midX = (gx + nGx) * 0.5;
      const midZ = (gz + nGz) * 0.5;
      const midY = (gy + nGy) * 0.5 + 0.66;
      const span = Math.hypot(nGx - gx, nGz - gz);
      const pitch = -Math.atan2(nGy - gy, span || 1);

      dummy.position.set(midX, midY, midZ);
      dummy.rotation.set(pitch, yaw, 0);
      dummy.scale.set(1, 1, span / 5.2);
      dummy.updateMatrix();
      railBeamMatrices.push(dummy.matrix.clone());
    }

    // Yellow chevron curve warning signs on sharper corners along outer shoulder
    if (Math.abs(turnCross) > 0.044 && s - lastChevronS > 22) {
      lastChevronS = s;
      const ox = pt.x - lakeSideX * 6.8;
      const oz = pt.z - lakeSideZ * 6.8;
      const oy = sampleLakeMeshHeight(ox, oz);
      const signYaw = Math.atan2(-dirX, -dirZ);
      dummy.position.set(ox, oy + 1.2, oz);
      dummy.rotation.set(0, signYaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chevronMatrices.push(dummy.matrix.clone());
    } else if (i % 12 === 0) {
      const mx = pt.x - lakeSideX * 6.5;
      const mz = pt.z - lakeSideZ * 6.5;
      const my = sampleLakeMeshHeight(mx, mz);
      dummy.position.set(mx, my + 0.46, mz);
      dummy.rotation.set(0, Math.atan2(dirX, dirZ), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      milepostMatrices.push(dummy.matrix.clone());
    }
  }

  const steelMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0x7b838a, roughness: 0.55, metalness: 0.62 })),
    'lake-guardsteel-v1'
  );
  const darkWoodMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0x4b3826, roughness: 0.9, metalness: 0.04 })),
    'lake-guardwood-v1'
  );
  const milepostMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0xd4d6d0, roughness: 0.8, metalness: 0.08 })),
    'lake-milepost-v1'
  );
  const chevronTex = track(createChevronSignTexture());
  const chevronMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: chevronTex,
        roughness: 0.62,
        metalness: 0.12,
      })
    ),
    'lake-chevron-v1'
  );

  const addInstanced = (geo, mat, matrices, colors = null, castShadow = true) => {
    if (matrices.length === 0) return null;
    const inst = track(new THREE.InstancedMesh(geo, mat, matrices.length));
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
      if (colors) inst.setColorAt(i, colors[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    detailsRoot.add(inst);
    return inst;
  };

  addInstanced(track(new THREE.BoxGeometry(0.14, 0.9, 0.14)), darkWoodMat, railPostMatrices);
  addInstanced(track(new THREE.BoxGeometry(0.08, 0.26, 5.28)), steelMat, railBeamMatrices);
  addInstanced(track(new THREE.CylinderGeometry(0.09, 0.1, 0.95, 6)), milepostMat, milepostMatrices);
  if (chevronMatrices.length > 0) {
    addInstanced(track(new THREE.BoxGeometry(0.95, 0.95, 0.08)), chevronMat, chevronMatrices);
    // Steel post under each chevron sign
    const chevronPostGeo = track(new THREE.CylinderGeometry(0.05, 0.06, 2.2, 6));
    const chevronPostMats = chevronMatrices.map((m) => {
      const pm = m.clone();
      pm.elements[13] -= 0.45;
      return pm;
    });
    addInstanced(chevronPostGeo, darkWoodMat, chevronPostMats);
  }

  // --- 3. Lakeside Reeds / Cattails & Sun-Bleached Shoreline Driftwood ---
  // Crossed vertical blades for rich low-cost 3D reed clumps
  const bladeA = new THREE.PlaneGeometry(0.9, 1.55, 1, 1);
  bladeA.translate(0, 0.72, 0);
  const bladeB = bladeA.clone();
  bladeB.rotateY(Math.PI * 0.5);

  const mergedReedPos = [];
  const mergedReedNorm = [];
  const mergedReedUv = [];
  const mergedReedIdx = [];
  const appendPlane = (g, offset) => {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const uv = g.attributes.uv.array;
    const idx = g.index.array;
    for (let k = 0; k < p.length; k++) mergedReedPos.push(p[k]);
    for (let k = 0; k < n.length; k++) mergedReedNorm.push(n[k]);
    for (let k = 0; k < uv.length; k++) mergedReedUv.push(uv[k]);
    for (let k = 0; k < idx.length; k++) mergedReedIdx.push(idx[k] + offset);
  };
  appendPlane(bladeA, 0);
  appendPlane(bladeB, bladeA.attributes.position.count);
  bladeA.dispose();
  bladeB.dispose();

  const reedGeo = track(new THREE.BufferGeometry());
  reedGeo.setAttribute('position', new THREE.Float32BufferAttribute(mergedReedPos, 3));
  reedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(mergedReedNorm, 3));
  reedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mergedReedUv, 2));
  reedGeo.setIndex(mergedReedIdx);

  // Painted cattail / reed clump alpha texture
  const reedCanvas = document.createElement('canvas');
  reedCanvas.width = 64;
  reedCanvas.height = 64;
  const rCtx = reedCanvas.getContext('2d');
  rCtx.clearRect(0, 0, 64, 64);
  for (let b = 0; b < 9; b++) {
    const bx = 8 + b * 5.8 + (hash2D(b, 7) - 0.5) * 3;
    const topY = 8 + hash2D(b, 13) * 18;
    const lean = (hash2D(b, 21) - 0.5) * 8;
    rCtx.strokeStyle = b % 2 === 0 ? '#5c6b32' : '#7a7536';
    rCtx.lineWidth = 2.4;
    rCtx.beginPath();
    rCtx.moveTo(bx, 64);
    rCtx.quadraticCurveTo(bx + lean * 0.4, 38, bx + lean, topY);
    rCtx.stroke();
    if (b % 3 === 1) {
      rCtx.fillStyle = '#4e331e';
      rCtx.fillRect(bx + lean - 1.5, topY + 2, 3.2, 8);
    }
  }
  const reedTex = track(new THREE.CanvasTexture(reedCanvas));
  reedTex.colorSpace = THREE.SRGBColorSpace;

  const reedMat = patchMat(
    track(
      new THREE.MeshStandardMaterial({
        map: reedTex,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.9,
        metalness: 0.02,
      })
    ),
    'lake-reed-v1'
  );

  // Sightline clearance from cabin to pier
  const sightDx = lakeCenterX - cabinX;
  const sightDz = lakeCenterZ - cabinZ;
  const sightLen = Math.hypot(sightDx, sightDz) || 1;
  const sightFwdX = sightDx / sightLen;
  const sightFwdZ = sightDz / sightLen;
  const nearCabinOrPier = (x, z) => {
    if (Math.hypot(x - cabinX, z - cabinZ) < 18) return true;
    const rx = x - cabinX;
    const rz = z - cabinZ;
    const along = rx * sightFwdX + rz * sightFwdZ;
    const perp = Math.abs(-rx * sightFwdZ + rz * sightFwdX);
    return along >= -4 && along <= 42 && perp < 11;
  };

  const reedMatrices = [];
  const reedColors = [];
  for (let i = 0; i < 2800 && reedMatrices.length < 440; i++) {
    const ang = hash2D(i * 1.37, 19.3) * Math.PI * 2;
    const dist = 165 + hash2D(i * 2.19, 47.1) * 74;
    const x = lakeCenterX + Math.cos(ang) * dist;
    const z = lakeCenterZ + Math.sin(ang) * dist * 1.18;
    const h = sampleLakeMeshHeight(x, z);
    if (h < -0.28 || h > 0.72) continue;
    if (nearCabinOrPier(x, z)) continue;

    const s = 0.72 + hash2D(i, 31) * 0.78;
    dummy.position.set(x, h - 0.05, z);
    dummy.rotation.set(0, hash2D(i, 53) * Math.PI, 0);
    dummy.scale.set(s, s * (0.85 + hash2D(i, 67) * 0.5), s);
    dummy.updateMatrix();
    reedMatrices.push(dummy.matrix.clone());

    const shade = 0.72 + hash2D(i, 89) * 0.42;
    reedColors.push(new THREE.Color(shade, shade * 1.02, shade * 0.88));
  }
  addInstanced(reedGeo, reedMat, reedMatrices, reedColors, false);

  // Sun-bleached shoreline driftwood logs
  const driftwoodGeo = track(new THREE.CylinderGeometry(0.16, 0.25, 3.6, 6));
  driftwoodGeo.rotateZ(Math.PI * 0.5);
  const driftwoodMat = patchMat(
    track(new THREE.MeshStandardMaterial({ color: 0x9b907f, roughness: 0.94, metalness: 0.02 })),
    'lake-driftwood-v1'
  );
  const driftwoodMatrices = [];
  for (let i = 0; i < 900 && driftwoodMatrices.length < 34; i++) {
    const ang = hash2D(i * 2.41, 71.3) * Math.PI * 2;
    const dist = 175 + hash2D(i * 3.13, 29.7) * 62;
    const x = lakeCenterX + Math.cos(ang) * dist;
    const z = lakeCenterZ + Math.sin(ang) * dist * 1.18;
    const h = sampleLakeMeshHeight(x, z);
    if (h < 0.12 || h > 1.35) continue;
    if (nearCabinOrPier(x, z)) continue;

    const s = 0.75 + hash2D(i, 17) * 0.85;
    dummy.position.set(x, h + 0.06, z);
    dummy.rotation.set(
      (hash2D(i, 41) - 0.5) * 0.16,
      hash2D(i, 63) * Math.PI * 2,
      (hash2D(i, 87) - 0.5) * 0.12
    );
    dummy.scale.set(s, s * 0.85, s * 0.85);
    dummy.updateMatrix();
    driftwoodMatrices.push(dummy.matrix.clone());
  }
  addInstanced(driftwoodGeo, driftwoodMat, driftwoodMatrices);

  // --- 4. Circling Bald Eagle over Lake Hemet (Airwolf homage) ---
  const eagleGroup = new THREE.Group();
  eagleGroup.name = 'Lake_Hemet_Eagle';
  detailsRoot.add(eagleGroup);

  const eagleBodyMat = track(
    new THREE.MeshStandardMaterial({ color: 0x3b2718, roughness: 0.82, metalness: 0.04 })
  );
  const eagleWhiteMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf4f2eb, roughness: 0.78, metalness: 0.04 })
  );
  const eagleBeakMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe6a828, roughness: 0.5, metalness: 0.1 })
  );

  // Local eagle faces +Z
  const eBody = new THREE.Mesh(track(new THREE.ConeGeometry(0.24, 1.35, 6)), eagleBodyMat);
  eBody.rotation.x = Math.PI * 0.5;
  const eHead = new THREE.Mesh(track(new THREE.SphereGeometry(0.18, 6, 5)), eagleWhiteMat);
  eHead.position.set(0, 0.06, 0.72);
  const eBeak = new THREE.Mesh(track(new THREE.ConeGeometry(0.06, 0.2, 5)), eagleBeakMat);
  eBeak.rotation.x = Math.PI * 0.5;
  eBeak.position.set(0, 0.03, 0.92);
  const eTail = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.05, 0.56)), eagleWhiteMat);
  eTail.position.set(0, 0.02, -0.78);
  eagleGroup.add(eBody, eHead, eBeak, eTail);

  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.15, 0.04, 0.12);
  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.set(0.15, 0.04, 0.12);

  const wingGeo = track(new THREE.BoxGeometry(1.45, 0.045, 0.54));
  const lWing = new THREE.Mesh(wingGeo, eagleBodyMat);
  lWing.position.set(-0.72, 0, -0.05);
  lWing.rotation.y = 0.16;
  const rWing = new THREE.Mesh(wingGeo, eagleBodyMat);
  rWing.position.set(0.72, 0, -0.05);
  rWing.rotation.y = -0.16;
  leftWingPivot.add(lWing);
  rightWingPivot.add(rWing);
  eagleGroup.add(leftWingPivot, rightWingPivot);
  eagleGroup.scale.setScalar(1.45);

  const eagleCenterX = (lakeCenterX + cabinX) * 0.5;
  const eagleCenterZ = (lakeCenterZ + cabinZ) * 0.5;

  return {
    update(_dt, clock) {
      // Gentle thermal soaring circle over Lake Hemet & Hawke's cabin
      const theta = clock * 0.21;
      const rx = 112;
      const rz = 128;
      const ex = eagleCenterX + Math.cos(theta) * rx;
      const ez = eagleCenterZ + Math.sin(theta) * rz;
      const ey = 42 + Math.sin(clock * 0.42) * 6.5;

      const vx = -Math.sin(theta) * rx;
      const vz = Math.cos(theta) * rz;
      eagleGroup.position.set(ex, ey, ez);
      eagleGroup.rotation.set(0, Math.atan2(vx, vz), 0.24 + Math.sin(clock * 0.6) * 0.06);

      // Periodic 3-beat wing flap alternating with steady thermal soaring glides
      const cycle = clock % 7.5;
      const flap = cycle < 2.1 ? Math.sin(cycle * Math.PI * 2.8) * 0.42 : 0.07;
      leftWingPivot.rotation.z = flap;
      rightWingPivot.rotation.z = -flap;
    },
    dispose() {
      scene.remove(detailsRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
