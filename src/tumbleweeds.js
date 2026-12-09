import * as THREE from 'three';

const TUMBLEWEED_COUNT = 68;
const ACTIVE_RADIUS = 380;
const FADE_START_RADIUS = 325;
const LAIR_EXCLUSION_RADIUS = 82;
const GRAVITY = 15.5;

// Prevailing desert crosswind (roughly WSW -> ENE across the canyons)
const WIND_DIR_X = 0.86;
const WIND_DIR_Z = 0.51;

function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Builds an organic, tangled 3D tumbleweed geometry (dried Russian thistle)
 * out of tapered, crooked 3-sided woody twigs with vertex color shading
 * (darker core, sun-bleached straw outer tips).
 */
function createTumbleweedGeometry() {
  const rand = createSeededRandom(19840122);
  const positions = [];
  const normals = [];
  const colors = [];

  const coreColor = new THREE.Color(0x4b321d);
  const midColor = new THREE.Color(0x8a6539);
  const tipColor = new THREE.Color(0xc29860);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const sideA = new THREE.Vector3();
  const sideB = new THREE.Vector3();
  const refUp = new THREE.Vector3(0, 1, 0);
  const refAlt = new THREE.Vector3(1, 0, 0);
  const triN = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  const ring0 = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const ring1 = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  function pushTriangle(a, b, c, ca, cb, cc) {
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    triN.crossVectors(e1, e2).normalize();

    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(triN.x, triN.y, triN.z, triN.x, triN.y, triN.z, triN.x, triN.y, triN.z);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  }

  function colorForRadius(pt, outColor) {
    const r = Math.min(1.15, pt.length());
    if (r < 0.55) {
      outColor.copy(coreColor).lerp(midColor, r / 0.55);
    } else {
      outColor.copy(midColor).lerp(tipColor, Math.min(1, (r - 0.55) / 0.55));
    }
    const jitter = (rand() - 0.5) * 0.08;
    outColor.r = THREE.MathUtils.clamp(outColor.r + jitter, 0, 1);
    outColor.g = THREE.MathUtils.clamp(outColor.g + jitter * 0.85, 0, 1);
    outColor.b = THREE.MathUtils.clamp(outColor.b + jitter * 0.65, 0, 1);
    return outColor;
  }

  const colA = new THREE.Color();
  const colB = new THREE.Color();

  function addTwigSegment(start, end, r0, r1) {
    dir.subVectors(end, start);
    const len = dir.length();
    if (len < 0.001) return;
    dir.divideScalar(len);

    const ref = Math.abs(dir.y) > 0.9 ? refAlt : refUp;
    sideA.crossVectors(dir, ref).normalize();
    sideB.crossVectors(dir, sideA).normalize();

    for (let k = 0; k < 3; k++) {
      const ang = (k * Math.PI * 2) / 3;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      ring0[k]
        .copy(start)
        .addScaledVector(sideA, ca * r0)
        .addScaledVector(sideB, sa * r0);
      ring1[k]
        .copy(end)
        .addScaledVector(sideA, ca * r1)
        .addScaledVector(sideB, sa * r1);
    }

    colorForRadius(start, colA);
    colorForRadius(end, colB);

    for (let k = 0; k < 3; k++) {
      const kn = (k + 1) % 3;
      pushTriangle(ring0[k], ring0[kn], ring1[kn], colA, colA, colB);
      pushTriangle(ring0[k], ring1[kn], ring1[k], colA, colB, colB);
    }
  }

  function randomUnitVec(out) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    return out.set(s * Math.cos(theta), u, s * Math.sin(theta));
  }

  // 1. Gnarled central woody core & radiating main stems
  const stemDir = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const spurEnd = new THREE.Vector3();
  const cur = new THREE.Vector3();
  const next = new THREE.Vector3();

  const MAIN_STEMS = 26;
  for (let i = 0; i < MAIN_STEMS; i++) {
    randomUnitVec(stemDir);
    cur.copy(stemDir).multiplyScalar(0.06 + rand() * 0.14);

    // Random curl tangent so stems wrap organically around the bush
    randomUnitVec(tangent);
    tangent.cross(stemDir).normalize();

    let radius = 0.044 + rand() * 0.016;
    const segments = 4;
    for (let s = 0; s < segments; s++) {
      const t = (s + 1) / segments;
      const stepLen = 0.24 + rand() * 0.14;
      // Bend outward then curl tangentially like dried thistle branches
      next
        .copy(cur)
        .addScaledVector(stemDir, stepLen * (1.05 - t * 0.45))
        .addScaledVector(tangent, stepLen * (0.35 + t * 0.55));
      // Slight organic kink
      next.x += (rand() - 0.5) * 0.12;
      next.y += (rand() - 0.5) * 0.12;
      next.z += (rand() - 0.5) * 0.12;

      // Keep within irregular organic envelope (slightly oblate)
      const len = next.length();
      const maxR = 0.92 + rand() * 0.2;
      if (len > maxR) {
        next.multiplyScalar(maxR / len);
      }

      const nextRadius = Math.max(0.014, radius * 0.72);
      addTwigSegment(cur, next, radius, nextRadius);

      // Forking side spur on outer segments
      if (s >= 1 && rand() < 0.72) {
        randomUnitVec(p0);
        spurEnd
          .copy(next)
          .addScaledVector(p0, 0.22 + rand() * 0.22)
          .addScaledVector(tangent, 0.14);
        const sl = spurEnd.length();
        if (sl > 1.12) spurEnd.multiplyScalar(1.12 / sl);
        addTwigSegment(next, spurEnd, nextRadius * 0.95, 0.012);
      }

      cur.copy(next);
      radius = nextRadius;
    }
  }

  // 2. Outer looping shell twigs that give the iconic airy tumbleweed silhouette
  const SHELL_ARCS = 18;
  const radial = new THREE.Vector3();
  for (let i = 0; i < SHELL_ARCS; i++) {
    randomUnitVec(p0);
    randomUnitVec(tangent);
    tangent.cross(p0).normalize();

    const arcR = 0.58 + rand() * 0.36;
    cur.copy(p0).multiplyScalar(arcR);

    for (let s = 0; s < 3; s++) {
      p1.copy(cur).addScaledVector(tangent, 0.34 + rand() * 0.18);
      p1.x += (rand() - 0.5) * 0.14;
      p1.y += (rand() - 0.5) * 0.14;
      p1.z += (rand() - 0.5) * 0.14;
      p1.normalize().multiplyScalar(arcR + (rand() - 0.5) * 0.16);

      addTwigSegment(cur, p1, 0.026, 0.017);
      tangent.subVectors(p1, cur);
      radial.copy(p1).normalize();
      tangent.addScaledVector(radial, -tangent.dot(radial));
      if (tangent.lengthSq() > 1e-5) {
        tangent.normalize();
      }
      cur.copy(p1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(34, 15, 8, 0.62)');
  grad.addColorStop(0.55, 'rgba(42, 18, 10, 0.30)');
  grad.addColorStop(1.0, 'rgba(42, 18, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a pooled, instanced desert tumbleweed system that rolls, hops,
 * responds to terrain slopes, wind gusts, and low-altitude helicopter rotor wash.
 */
export function createDesertTumbleweeds(scene, getGroundHeight) {
  const rand = createSeededRandom(80860515);

  const tumbleGeo = createTumbleweedGeometry();
  const tumbleMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
  });

  const tumbleMesh = new THREE.InstancedMesh(tumbleGeo, tumbleMat, TUMBLEWEED_COUNT);
  tumbleMesh.frustumCulled = false;
  scene.add(tumbleMesh);

  const shadowGeo = new THREE.PlaneGeometry(2.5, 2.5);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, TUMBLEWEED_COUNT);
  shadowMesh.frustumCulled = false;
  scene.add(shadowMesh);

  const items = [];
  const dummyObj = new THREE.Object3D();
  const shadowObj = new THREE.Object3D();
  const rollAxis = new THREE.Vector3();
  const stepQuat = new THREE.Quaternion();
  const wobbleAxis = new THREE.Vector3();
  const instColor = new THREE.Color();

  let windTime = 0;

  function sampleSlope(x, z) {
    const eps = 1.8;
    const hL = getGroundHeight(x - eps, z);
    const hR = getGroundHeight(x + eps, z);
    const hD = getGroundHeight(x, z - eps);
    const hU = getGroundHeight(x, z + eps);
    return {
      dhdx: (hR - hL) / (2 * eps),
      dhdz: (hU - hD) / (2 * eps),
    };
  }

  function findSpawnLocation(centerX, centerZ, preferEdge) {
    let bestX = centerX + 120;
    let bestZ = centerZ - 120;
    let bestScore = Infinity;

    for (let attempt = 0; attempt < 18; attempt++) {
      let dist;
      let ang;
      if (preferEdge) {
        // Spawn mostly on the upwind rim or ahead of the player
        dist = FADE_START_RADIUS + rand() * (ACTIVE_RADIUS - FADE_START_RADIUS - 8);
        const upwindAng = Math.atan2(-WIND_DIR_Z, -WIND_DIR_X);
        ang = upwindAng + (rand() - 0.5) * Math.PI * 1.45;
      } else {
        dist = 75 + Math.sqrt(rand()) * (ACTIVE_RADIUS - 85);
        ang = rand() * Math.PI * 2;
      }

      const x = centerX + Math.cos(ang) * dist;
      const z = centerZ + Math.sin(ang) * dist;

      // Stay outside the Airwolf Lair volcanic mesa
      if (Math.hypot(x, z) < LAIR_EXCLUSION_RADIUS) continue;

      const y = getGroundHeight(x, z);
      const { dhdx, dhdz } = sampleSlope(x, z);
      const slopeMag = Math.hypot(dhdx, dhdz);

      // Strongly prefer valley / canyon floors and gentle dunes
      if (y < 14 && slopeMag < 0.42) {
        return { x, z, y };
      }

      const score = Math.max(0, y - 6) * 2.5 + slopeMag * 35;
      if (score < bestScore) {
        bestScore = score;
        bestX = x;
        bestZ = z;
      }
    }

    return { x: bestX, z: bestZ, y: getGroundHeight(bestX, bestZ) };
  }

  function initItem(item, centerX, centerZ, preferEdge) {
    const loc = findSpawnLocation(centerX, centerZ, preferEdge);
    item.x = loc.x;
    item.z = loc.z;
    item.groundY = loc.y;
    item.height = rand() * 0.35;
    item.vy = 0;

    // Hero-readable desert tumbleweed sizes (0.85m - 1.95m radius)
    const sizeRoll = rand();
    item.radius =
      sizeRoll < 0.18
        ? 1.55 + rand() * 0.4
        : sizeRoll < 0.72
          ? 1.05 + rand() * 0.5
          : 0.78 + rand() * 0.28;

    // Subtle organic asymmetry
    item.scaleX = item.radius * (0.9 + rand() * 0.22);
    item.scaleY = item.radius * (0.82 + rand() * 0.24);
    item.scaleZ = item.radius * (0.9 + rand() * 0.22);

    item.windFactor = 0.75 + rand() * 0.55;
    item.gustPhase = rand() * Math.PI * 2;
    item.hopCooldown = rand() * 1.4;
    item.wobbleSign = rand() < 0.5 ? -1 : 1;

    const baseSpeed = (5.5 + rand() * 5.0) * item.windFactor;
    item.vx = WIND_DIR_X * baseSpeed;
    item.vz = WIND_DIR_Z * baseSpeed;

    item.quat.setFromEuler(
      new THREE.Euler(rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2)
    );
  }

  for (let i = 0; i < TUMBLEWEED_COUNT; i++) {
    const item = {
      x: 0,
      z: 0,
      groundY: 0,
      height: 0,
      vy: 0,
      vx: 0,
      vz: 0,
      radius: 1.2,
      scaleX: 1.2,
      scaleY: 1.1,
      scaleZ: 1.2,
      windFactor: 1,
      gustPhase: 0,
      hopCooldown: 0,
      wobbleSign: 1,
      quat: new THREE.Quaternion(),
    };
    initItem(item, 0, 0, false);
    items.push(item);

    // Slight per-instance warm/straw tint variation
    const tint = 0.86 + rand() * 0.28;
    instColor.setRGB(tint, tint * (0.94 + rand() * 0.08), tint * (0.84 + rand() * 0.1));
    tumbleMesh.setColorAt(i, instColor);
  }
  if (tumbleMesh.instanceColor) {
    tumbleMesh.instanceColor.needsUpdate = true;
  }

  function writeInstanceMatrices(playerX, playerZ) {
    for (let i = 0; i < TUMBLEWEED_COUNT; i++) {
      const it = items[i];
      const dist = Math.hypot(it.x - playerX, it.z - playerZ);
      const edgeFade =
        dist <= FADE_START_RADIUS
          ? 1
          : Math.max(0, 1 - (dist - FADE_START_RADIUS) / (ACTIVE_RADIUS - FADE_START_RADIUS));

      const s = edgeFade;
      dummyObj.position.set(it.x, it.groundY + it.scaleY * 0.86 * s + it.height, it.z);
      dummyObj.quaternion.copy(it.quat);
      dummyObj.scale.set(it.scaleX * s, it.scaleY * s, it.scaleZ * s);
      dummyObj.updateMatrix();
      tumbleMesh.setMatrixAt(i, dummyObj.matrix);

      // Contact shadow shrinks/fades slightly when bouncing high
      const shadowScale = it.radius * s * (1 + it.height * 0.08) * Math.max(0.2, 1 - it.height * 0.12);
      shadowObj.position.set(it.x, it.groundY + 0.09, it.z);
      shadowObj.rotation.set(0, 0, 0);
      shadowObj.scale.set(shadowScale, 1, shadowScale);
      shadowObj.updateMatrix();
      shadowMesh.setMatrixAt(i, shadowObj.matrix);
    }

    tumbleMesh.instanceMatrix.needsUpdate = true;
    shadowMesh.instanceMatrix.needsUpdate = true;
  }

  // Initial placement
  writeInstanceMatrices(0, 0);

  return {
    update(playerPos, dt) {
      if (dt <= 0) {
        writeInstanceMatrices(playerPos.x, playerPos.z);
        return;
      }

      const stepDt = Math.min(dt, 0.05);
      windTime += stepDt;

      // Global desert gust wave + subtle crosswind sway
      const globalGust =
        1.0 + 0.42 * Math.sin(windTime * 0.55) + 0.24 * Math.sin(windTime * 1.45 + 1.2);
      const swayAngle = Math.sin(windTime * 0.28) * 0.24;
      const cosS = Math.cos(swayAngle);
      const sinS = Math.sin(swayAngle);
      const wDirX = WIND_DIR_X * cosS - WIND_DIR_Z * sinS;
      const wDirZ = WIND_DIR_X * sinS + WIND_DIR_Z * cosS;

      const px = playerPos.x;
      const py = playerPos.y;
      const pz = playerPos.z;
      const playerGroundY = getGroundHeight(px, pz);
      const playerAGL = Math.max(0, py - playerGroundY);
      const washActive = playerAGL < 42;

      for (let i = 0; i < TUMBLEWEED_COUNT; i++) {
        const it = items[i];

        const dxP = it.x - px;
        const dzP = it.z - pz;
        const distFromPlayer = Math.hypot(dxP, dzP);

        // Recycle tumbleweeds that drifted outside the active bubble around player
        if (distFromPlayer > ACTIVE_RADIUS + 18) {
          initItem(it, px, pz, true);
          continue;
        }

        // Local gust variation
        const localGust =
          globalGust + 0.35 * Math.sin(windTime * 1.15 + it.gustPhase + it.x * 0.018);
        const targetWindSpeed = Math.max(2.2, 8.2 * it.windFactor * localGust);
        const targetVx = wDirX * targetWindSpeed;
        const targetVz = wDirZ * targetWindSpeed;

        // Aerodynamic drag toward wind velocity
        const drag = 1 - Math.exp(-1.85 * stepDt);
        it.vx += (targetVx - it.vx) * drag;
        it.vz += (targetVz - it.vz) * drag;

        // Terrain slope acceleration & steep cliff deflection
        const { dhdx, dhdz } = sampleSlope(it.x, it.z);
        const slopeMag = Math.hypot(dhdx, dhdz);
        if (slopeMag > 0.02) {
          // Gravity pulls tumbleweed downhill
          it.vx -= dhdx * 9.5 * stepDt;
          it.vz -= dhdz * 9.5 * stepDt;

          // Deflect off steep mesa walls
          if (slopeMag > 0.58) {
            const nx = -dhdx / slopeMag;
            const nz = -dhdz / slopeMag;
            const vn = it.vx * nx + it.vz * nz;
            if (vn < 0) {
              it.vx -= 1.6 * vn * nx;
              it.vz -= 1.6 * vn * nz;
            }
            it.vx += nx * 4.5 * stepDt;
            it.vz += nz * 4.5 * stepDt;
          }
        }

        // Keep out of the Airwolf Lair volcanic mesa exterior
        const distLair = Math.hypot(it.x, it.z);
        if (distLair < LAIR_EXCLUSION_RADIUS) {
          const invL = distLair > 0.001 ? 1 / distLair : 1;
          const nx = it.x * invL;
          const nz = it.z * invL;
          it.x = nx * LAIR_EXCLUSION_RADIUS;
          it.z = nz * LAIR_EXCLUSION_RADIUS;
          const vn = it.vx * nx + it.vz * nz;
          if (vn < 0) {
            it.vx -= 1.7 * vn * nx;
            it.vz -= 1.7 * vn * nz;
          }
        }

        // Low-altitude helicopter rotor downwash blasts nearby tumbleweeds outward & upward
        if (washActive && distFromPlayer < 46 && distFromPlayer > 0.5) {
          const horizFactor = 1 - distFromPlayer / 46;
          const altFactor = 1 - playerAGL / 42;
          const washStrength = horizFactor * horizFactor * altFactor;
          const invD = 1 / distFromPlayer;
          it.vx += dxP * invD * 38 * washStrength * stepDt;
          it.vz += dzP * invD * 38 * washStrength * stepDt;
          if (it.height < 0.25 && washStrength > 0.14) {
            it.vy = Math.max(it.vy, 3.2 + washStrength * 7.5);
          }
        }

        // Integrate horizontal motion
        const moveX = it.vx * stepDt;
        const moveZ = it.vz * stepDt;
        it.x += moveX;
        it.z += moveZ;

        const prevGroundY = it.groundY;
        const newGroundY = getGroundHeight(it.x, it.z);
        it.groundY = newGroundY;

        // Preserve world vertical position across ground undulation
        it.height += prevGroundY - newGroundY;

        // Vertical hopping & bouncing physics
        it.hopCooldown -= stepDt;
        if (it.height <= 0) {
          it.height = 0;
          const speed = Math.hypot(it.vx, it.vz);
          if (it.vy < -2.2) {
            // Elastic bounce off desert floor
            it.vy = -it.vy * 0.42;
          } else if (it.hopCooldown <= 0 && speed > 3.2) {
            // Natural irregular hop over desert sand ripples & rocks
            const gustBoost = Math.max(0, localGust - 0.85);
            it.vy = (1.6 + rand() * 2.8 + gustBoost * 2.1) * Math.min(1.4, speed / 7.5);
            it.hopCooldown = 0.45 + rand() * 1.35;
          } else {
            it.vy = 0;
          }
        } else {
          it.vy -= GRAVITY * stepDt;
        }
        it.height += it.vy * stepDt;
        if (it.height < 0) {
          it.height = 0;
          if (it.vy < -1.8) {
            it.vy = -it.vy * 0.38;
          } else {
            it.vy = 0;
          }
        }

        // True rolling rotation matched to ground travel + subtle organic wobble
        const stepDist = Math.hypot(moveX, moveZ);
        if (stepDist > 0.0005) {
          rollAxis.set(moveZ / stepDist, 0, -moveX / stepDist);
          const angle = (stepDist / Math.max(0.5, it.radius)) * 1.05;
          stepQuat.setFromAxisAngle(rollAxis, angle);
          it.quat.premultiply(stepQuat);

          // Subtle lateral precession so the irregular bush tumbles naturally
          wobbleAxis.set(moveX / stepDist, 0.35 * it.wobbleSign, moveZ / stepDist).normalize();
          stepQuat.setFromAxisAngle(wobbleAxis, angle * 0.14 * it.wobbleSign);
          it.quat.premultiply(stepQuat);
          it.quat.normalize();
        }
      }

      writeInstanceMatrices(px, pz);
    },
  };
}
