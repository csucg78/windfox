import * as THREE from 'three';
import { MAX_TERRAIN_OBSTACLE_Y } from '../core/constants.js';

function spriteHash(ix, iy, seed) {
  let h =
    Math.imul(ix | 0, 374761393) +
    Math.imul(iy | 0, 668265263) +
    Math.imul(Math.round(seed * 100), 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function spriteNoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = spriteHash(ix, iy, seed);
  const b = spriteHash(ix + 1, iy, seed);
  const c = spriteHash(ix, iy + 1, seed);
  const d = spriteHash(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function spriteFbm(x, y, seed) {
  let v = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * spriteNoise(x * freq, y * freq, seed + i * 19.3);
    freq *= 2.05;
    amp *= 0.5;
  }
  return v;
}

function createCloudSpriteTexture(mode = 'smoke', seed = 1.0) {
  const size = mode === 'glow' ? 128 : 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  if (mode === 'glow') {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
    grad.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 232, 165, 0.92)');
    grad.addColorStop(0.5, 'rgba(255, 138, 42, 0.42)');
    grad.addColorStop(0.78, 'rgba(255, 64, 16, 0.10)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const density = new Float32Array(size * size);
    const freq = mode === 'fire' ? 4.8 : 4.2;

    for (let py = 0; py < size; py++) {
      const ny = (py / size) * 2 - 1;
      for (let px = 0; px < size; px++) {
        const nx = (px / size) * 2 - 1;
        const r = Math.hypot(nx, ny);
        if (r >= 1.0) {
          density[py * size + px] = 0;
          continue;
        }
        const wx = nx * freq + seed * 3.1;
        const wy = ny * freq - seed * 2.7;
        const warpX = (spriteFbm(wx * 0.65, wy * 0.65, seed + 5.2) - 0.5) * 1.15;
        const warpY = (spriteFbm(wx * 0.65 + 4.1, wy * 0.65 - 3.3, seed + 9.8) - 0.5) * 1.15;
        const n = spriteFbm(wx + warpX, wy + warpY, seed);

        const radial = Math.max(0, 1 - r * r);
        const edgeErode = Math.max(0, Math.min(1, (radial * 1.18 + (n - 0.48) * 0.82) * 1.15));
        const d = edgeErode * edgeErode * (3 - 2 * edgeErode) * Math.min(1, (1 - r) * 3.8);
        density[py * size + px] = d;
      }
    }

    for (let py = 0; py < size; py++) {
      const y0 = Math.max(0, py - 2);
      const y1 = Math.min(size - 1, py + 2);
      const ny = (py / size) * 2 - 1;
      for (let px = 0; px < size; px++) {
        const idx = py * size + px;
        const d = density[idx];
        if (d <= 0.002) continue;

        const x0 = Math.max(0, px - 2);
        const x1 = Math.min(size - 1, px + 2);
        const gx = (density[py * size + x1] - density[py * size + x0]) * 2.6;
        const gy = (density[y1 * size + px] - density[y0 * size + px]) * 2.6;

        const nx = (px / size) * 2 - 1;
        const sunDot = Math.max(
          -1,
          Math.min(1, -gx * 0.65 + gy * 0.75 + (nx * 0.35 - ny * 0.55) * 0.5)
        );
        const shade = 0.5 + 0.5 * sunDot;

        let rCol;
        let gCol;
        let bCol;
        let alpha;
        if (mode === 'fire') {
          const heat = Math.min(1, d * 0.85 + shade * 0.35);
          rCol = Math.round(255 * Math.min(1, 0.78 + heat * 0.28));
          gCol = Math.round(255 * Math.min(1, 0.58 + heat * 0.44));
          bCol = Math.round(255 * Math.min(1, 0.35 + heat * 0.58));
          alpha = Math.min(1, d * 1.15);
        } else {
          const lit = 0.42 + shade * 0.58;
          const rimWarm = Math.max(0, shade - 0.55) * 0.32;
          rCol = Math.round(255 * Math.min(1, lit * 1.02 + rimWarm));
          gCol = Math.round(255 * Math.min(1, lit * 0.96 + rimWarm * 0.62));
          bCol = Math.round(255 * Math.min(1, lit * 0.93 + rimWarm * 0.35));
          alpha = Math.min(1, Math.pow(d, 0.85) * 0.92);
        }

        const o = idx * 4;
        data[o] = rCol;
        data[o + 1] = gCol;
        data[o + 2] = bCol;
        data[o + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let _cachedVfxTextures = null;

function getVfxCloudTextures() {
  if (_cachedVfxTextures) return _cachedVfxTextures;
  _cachedVfxTextures = {
    fireCloudTex: createCloudSpriteTexture('fire', 3.7),
    smokeCloudTextures: [
      createCloudSpriteTexture('smoke', 1.3),
      createCloudSpriteTexture('smoke', 7.9),
      createCloudSpriteTexture('smoke', 15.4),
    ],
    blastGlowTex: createCloudSpriteTexture('glow', 1.0),
  };
  return _cachedVfxTextures;
}

/**
 * Self-contained pooled combat & crash VFX engine:
 * explosions, blackbody fireballs, billowing smoke, sand geysers, sparks,
 * tumbling wreckage debris, scorch craters, secondary cook-offs, and dynamic blast lights.
 */
export function createCombatVfx(scene, getGroundHeight, onExplosionAudio = null) {
  const vfxRoot = new THREE.Group();
  scene.add(vfxRoot);

  const { fireCloudTex, smokeCloudTextures, blastGlowTex } = getVfxCloudTextures();

  const fireballGeo = new THREE.SphereGeometry(1, 14, 10);
  const shockRingGeo = new THREE.RingGeometry(0.72, 1.0, 32);
  shockRingGeo.rotateX(-Math.PI / 2);
  const craterGeo = new THREE.CircleGeometry(1, 20);
  craterGeo.rotateX(-Math.PI / 2);
  const chipShardGeo = new THREE.BoxGeometry(0.65, 0.1, 0.95);
  const chunkDebrisGeo = new THREE.BoxGeometry(1.15, 0.72, 1.45);
  const plateDebrisGeo = new THREE.BoxGeometry(1.55, 0.14, 1.05);
  const sparkStreakGeo = new THREE.BoxGeometry(0.16, 0.16, 1.65);
  const flashGeo = new THREE.SphereGeometry(0.45, 6, 6);
  const wheelDebrisGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.44, 12);
  wheelDebrisGeo.rotateZ(Math.PI / 2);

  const allGeos = [
    fireballGeo,
    shockRingGeo,
    craterGeo,
    chipShardGeo,
    chunkDebrisGeo,
    plateDebrisGeo,
    sparkStreakGeo,
    flashGeo,
    wheelDebrisGeo,
  ];
  const allMaterials = [];
  const activeParticles = [];
  const cookOffs = [];

  const blastLights = Array.from({ length: 2 }, () => {
    const light = new THREE.PointLight(0xffaa44, 0, 95, 1.5);
    vfxRoot.add(light);
    return { light, age: 1, maxAge: 0.3, peak: 0 };
  });

  function triggerBlastLight(pos, peak = 22, maxAge = 0.32) {
    let slot = blastLights[0];
    if (blastLights[1].light.intensity < slot.light.intensity) {
      slot = blastLights[1];
    }
    slot.light.position.set(pos.x, pos.y + 3.5, pos.z);
    slot.light.intensity = peak;
    slot.peak = peak;
    slot.age = 0;
    slot.maxAge = maxAge;
  }

  function createParticlePool(
    count,
    geo,
    defaultColor,
    { side = THREE.FrontSide, depthWrite = false, polygonOffset = false, additive = false } = {}
  ) {
    const pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: defaultColor,
        transparent: true,
        opacity: 1,
        side,
        depthWrite,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        polygonOffset,
        polygonOffsetFactor: polygonOffset ? -3 : 0,
        polygonOffsetUnits: polygonOffset ? -3 : 0,
      });
      allMaterials.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      vfxRoot.add(mesh);
      pool.push({
        mesh,
        mat,
        isSprite: false,
        type: 'smoke',
        blackbody: false,
        easeOut: false,
        fadeIn: false,
        drag: 0,
        spinSpeed: 0,
        bounce: 0.35,
        trailsSmoke: false,
        trailsFire: false,
        trailTimer: 0,
        scaleAxis: new THREE.Vector3(1, 1, 1),
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1,
        endScale: 1,
        startOpacity: 1,
        active: false,
      });
    }
    return pool;
  }

  function createSpriteParticlePool(count, maps, defaultColor, { additive = false } = {}) {
    const mapList = Array.isArray(maps) ? maps : [maps];
    const pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: mapList[i % mapList.length],
        color: defaultColor,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      allMaterials.push(mat);
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      vfxRoot.add(sprite);
      pool.push({
        mesh: sprite,
        mat,
        isSprite: true,
        type: 'smoke',
        blackbody: false,
        smokeDark: false,
        emberLit: false,
        easeOut: false,
        fadeIn: false,
        drag: 0,
        spinSpeed: 0,
        bounce: 0.35,
        trailsSmoke: false,
        trailsFire: false,
        trailTimer: 0,
        scaleAxis: new THREE.Vector3(1, 1, 1),
        velocity: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1,
        endScale: 1,
        startOpacity: 1,
        active: false,
      });
    }
    return pool;
  }

  const smokePool = createSpriteParticlePool(200, smokeCloudTextures, 0x262122);
  const fireCloudPool = createSpriteParticlePool(84, fireCloudTex, 0xffaa38);
  const blastGlowPool = createSpriteParticlePool(20, blastGlowTex, 0xfff3c8, { additive: true });
  const flashPool = createParticlePool(28, flashGeo, 0xffe48f, {
    depthWrite: false,
    additive: true,
  });
  const fireballPool = createParticlePool(24, fireballGeo, 0xff9a3c, { depthWrite: false });
  const shockRingPool = createParticlePool(20, shockRingGeo, 0xffcc66, {
    side: THREE.DoubleSide,
    depthWrite: false,
    additive: true,
  });
  const sparkPool = createParticlePool(130, sparkStreakGeo, 0xffb84a, {
    depthWrite: false,
    additive: true,
  });
  const shardPool = createParticlePool(110, chipShardGeo, 0x4dff91, { depthWrite: true });
  const truckDebrisPool = createParticlePool(80, chunkDebrisGeo, 0x2a2d24, { depthWrite: true });
  const plateDebrisPool = createParticlePool(64, plateDebrisGeo, 0x30332a, { depthWrite: true });
  const wheelDebrisPool = createParticlePool(32, wheelDebrisGeo, 0x161719, { depthWrite: true });

  const craterPool = Array.from({ length: 24 }, () => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x171210,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    allMaterials.push(mat);
    const mesh = new THREE.Mesh(craterGeo, mat);
    mesh.visible = false;
    vfxRoot.add(mesh);
    return { mesh, mat };
  });
  let craterCursor = 0;

  const bbHot = new THREE.Color(0xfff4c2);
  const bbMid = new THREE.Color(0xff9b28);
  const bbOrange = new THREE.Color(0xff4210);
  const bbCoal = new THREE.Color(0x28100a);
  const smokeEmberCol = new THREE.Color(0x63351d);
  const smokeSootCol = new THREE.Color(0x231e20);
  const smokeHazeCol = new THREE.Color(0x6b5349);
  const dustStartCol = new THREE.Color(0xdca06d);
  const dustEndCol = new THREE.Color(0xb47952);
  const _tmpNext = new THREE.Vector3();

  function spawnScorchCrater(x, z, radius = 4.5) {
    const c = craterPool[craterCursor];
    craterCursor = (craterCursor + 1) % craterPool.length;
    const gy = getGroundHeight(x, z) + 0.1;
    c.mesh.position.set(x, gy, z);
    c.mesh.scale.setScalar(radius);
    c.mesh.visible = true;
  }

  function spawnFromPool(
    pool,
    type,
    x,
    y,
    z,
    colorHex,
    opacity,
    scale,
    endScale,
    maxAge,
    blackbody = false
  ) {
    let p = null;
    let oldest = pool[0];
    let maxFrac = -1;
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (!item.active) {
        p = item;
        break;
      }
      const frac = item.age / item.maxAge;
      if (frac > maxFrac) {
        maxFrac = frac;
        oldest = item;
      }
    }
    if (!p) {
      p = oldest;
    } else {
      p.active = true;
      activeParticles.push(p);
    }

    p.type = type;
    p.blackbody = blackbody;
    p.easeOut = false;
    p.fadeIn = false;
    p.drag = 0;
    p.spinSpeed = 0;
    p.bounce = 0.35;
    p.trailsSmoke = false;
    p.trailsFire = false;
    p.trailTimer = 0;
    if (p.scaleAxis) p.scaleAxis.set(1, 1, 1);
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = scale;
    p.endScale = endScale;
    p.startOpacity = opacity;
    p.mat.color.setHex(colorHex);
    p.mat.opacity = opacity;
    p.mesh.position.set(x, y, z);
    if (p.isSprite) {
      p.mat.rotation = Math.random() * Math.PI * 2;
    } else {
      p.mesh.rotation.set(0, 0, 0);
    }
    p.mesh.scale.setScalar(scale);
    p.mesh.visible = true;
    return p;
  }

  function spawnSmoke(x, y, z, scale = 1.0, dark = true, life = 1.6, vyBoost = 0, emberLit = false) {
    const p = spawnFromPool(
      smokePool,
      'smoke',
      x,
      y,
      z,
      dark ? (emberLit ? 0x63351d : 0x231e20) : 0xdca06d,
      dark ? 0.84 : 0.48,
      scale * 2.4,
      scale * 7.6,
      life
    );
    p.smokeDark = dark;
    p.emberLit = dark && emberLit;
    p.easeOut = true;
    p.fadeIn = true;
    p.drag = 0.65;
    p.spinSpeed = (Math.random() - 0.5) * 0.72;
    p.velocity.set(
      (Math.random() - 0.5) * 3.8,
      3.8 + Math.random() * 4.8 + vyBoost,
      (Math.random() - 0.5) * 3.8
    );
    return p;
  }

  function spawnWreckFlame(x, y, z) {
    const flame = spawnFromPool(
      fireCloudPool,
      'fire',
      x,
      y,
      z,
      0xffb23a,
      0.85,
      2.2 + Math.random() * 1.0,
      4.8 + Math.random() * 1.8,
      0.55 + Math.random() * 0.25,
      true
    );
    flame.easeOut = true;
    flame.drag = 1.2;
    flame.spinSpeed = (Math.random() - 0.5) * 2.5;
    flame.velocity.set(
      (Math.random() - 0.5) * 1.4,
      4.2 + Math.random() * 2.5,
      (Math.random() - 0.5) * 1.4
    );
    return flame;
  }

  function spawnBlastSparks(pos, count = 24, speedScale = 1.0) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (14 + Math.random() * 28) * speedScale;
      const vy = (10 + Math.random() * 24) * speedScale;
      const sp = spawnFromPool(
        sparkPool,
        'spark',
        pos.x + (Math.random() - 0.5) * 1.6,
        pos.y + 1.5 + Math.random() * 1.4,
        pos.z + (Math.random() - 0.5) * 1.6,
        i % 3 === 0 ? 0xfff5c0 : 0xff9a2e,
        0.98,
        0.85 + Math.random() * 0.65,
        0.2,
        0.65 + Math.random() * 0.75,
        true
      );
      sp.velocity.set(Math.cos(ang) * spd, vy, Math.sin(ang) * spd);
    }
  }

  function spawnMuzzleFlash(pos) {
    const p = spawnFromPool(
      flashPool,
      'flash',
      pos.x,
      pos.y,
      pos.z,
      0xffe48f,
      0.95,
      1.0,
      0.2,
      0.06
    );
    p.velocity.set(0, 0, 0);
  }

  function spawnImpactSparks(pos, scale = 1.0) {
    const fb = spawnFromPool(
      fireballPool,
      'flash',
      pos.x,
      pos.y,
      pos.z,
      0xfff4c2,
      0.95,
      0.9 * scale,
      3.6 * scale,
      0.28,
      true
    );
    fb.velocity.set(0, 2.2, 0);
    spawnSmoke(pos.x, pos.y + 0.5, pos.z, 1.15 * scale, false, 0.95, scale * 2.5);
  }

  function spawnSandGeyser(pos, scale = 1.0) {
    for (let i = 0; i < 4; i++) {
      spawnSmoke(
        pos.x + (Math.random() - 0.5) * 2.2,
        pos.y + 0.4 + i * 0.9,
        pos.z + (Math.random() - 0.5) * 2.2,
        1.1 * scale,
        false,
        1.25 + Math.random() * 0.4,
        (7 + i * 2.8) * scale
      );
    }
    triggerBlastLight(pos, 16 * scale, 0.24);
  }

  function spawnTruckExplosion(pos, isAA = false) {
    const blastScale = 0.82 + Math.random() * 0.56;
    const blowoutAng = Math.random() * Math.PI * 2;
    const blowoutDirX = Math.cos(blowoutAng);
    const blowoutDirZ = Math.sin(blowoutAng);
    const leanX = (Math.random() - 0.5) * 6.5 + blowoutDirX * 2.5;
    const leanZ = (Math.random() - 0.5) * 6.5 + blowoutDirZ * 2.5;

    triggerBlastLight(pos, 36 + Math.random() * 18, 0.38 + Math.random() * 0.22);
    spawnScorchCrater(pos.x, pos.z, (5.2 + Math.random() * 2.4) * blastScale);

    const glow = spawnFromPool(
      blastGlowPool,
      'flash',
      pos.x + (Math.random() - 0.5) * 1.2,
      pos.y + 2.2 + Math.random() * 1.2,
      pos.z + (Math.random() - 0.5) * 1.2,
      0xfff6d2,
      1.0,
      (5.5 + Math.random() * 3.0) * blastScale,
      (28.0 + Math.random() * 14.0) * blastScale,
      0.22 + Math.random() * 0.14
    );
    glow.easeOut = true;
    glow.velocity.set(leanX * 0.25, 2.5 + Math.random() * 2.5, leanZ * 0.25);

    const lobeCount = 7 + Math.floor(Math.random() * 6);
    for (let i = 0; i < lobeCount; i++) {
      const ang = (i / lobeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.85;
      const bias = 1 + Math.max(0, Math.cos(ang - blowoutAng)) * 0.65;
      const dist = (0.6 + Math.random() * 3.2) * bias;
      const ox = Math.cos(ang) * dist;
      const oz = Math.sin(ang) * dist;
      const fb = spawnFromPool(
        fireCloudPool,
        'fire',
        pos.x + ox,
        pos.y + 1.5 + Math.random() * 2.4,
        pos.z + oz,
        0xfff4c2,
        0.92 + Math.random() * 0.07,
        (3.5 + Math.random() * 3.2) * blastScale,
        (13.5 + Math.random() * 10.5) * blastScale * (0.85 + bias * 0.18),
        0.72 + Math.random() * 0.68,
        true
      );
      fb.easeOut = true;
      fb.drag = 1.8 + Math.random() * 1.3;
      fb.spinSpeed = (Math.random() - 0.5) * 3.0;
      fb.velocity.set(
        ox * (3.6 + Math.random() * 3.2),
        (5.0 + Math.random() * 11.0) * blastScale,
        oz * (3.6 + Math.random() * 3.2)
      );
    }

    const stemCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < stemCount; i++) {
      const ox = (Math.random() - 0.5) * 2.8;
      const oz = (Math.random() - 0.5) * 2.8;
      const stem = spawnFromPool(
        fireCloudPool,
        'fire',
        pos.x + ox,
        pos.y + 2.0 + i * (1.2 + Math.random() * 0.9),
        pos.z + oz,
        0xfff4c2,
        0.94,
        (3.8 + i * 0.6 + Math.random() * 1.4) * blastScale,
        (15.0 + Math.random() * 9.0) * blastScale,
        0.92 + i * 0.14 + Math.random() * 0.35,
        true
      );
      stem.easeOut = true;
      stem.drag = 1.2 + Math.random() * 0.6;
      stem.spinSpeed = (Math.random() - 0.5) * 2.4;
      stem.velocity.set(
        leanX * (0.35 + i * 0.14) + ox * 1.2,
        (11.5 + i * 3.8 + Math.random() * 5.0) * blastScale,
        leanZ * (0.35 + i * 0.14) + oz * 1.2
      );
    }

    const innerRing = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.65,
      pos.z,
      0xffe08a,
      0.88 + Math.random() * 0.1,
      2.2,
      (24.0 + Math.random() * 12.0) * blastScale,
      0.38 + Math.random() * 0.18
    );
    innerRing.easeOut = true;
    innerRing.velocity.set(0, 0, 0);

    const outerRing = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.45,
      pos.z,
      0xd99258,
      0.52 + Math.random() * 0.16,
      2.8,
      (34.0 + Math.random() * 14.0) * blastScale,
      0.72 + Math.random() * 0.32
    );
    outerRing.easeOut = true;
    outerRing.velocity.set(0, 0, 0);

    spawnBlastSparks(pos, 20 + Math.floor(Math.random() * 16), blastScale);

    const wheelCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < wheelCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const highArc = Math.random() < 0.55;
      const speed = (highArc ? 9 + Math.random() * 15 : 16 + Math.random() * 20) * blastScale;
      const vy = (highArc ? 20 + Math.random() * 18 : 11 + Math.random() * 12) * blastScale;
      const w = spawnFromPool(
        wheelDebrisPool,
        'debris',
        pos.x + Math.cos(ang) * (0.8 + Math.random() * 1.6),
        pos.y + 1.0 + Math.random() * 1.2,
        pos.z + Math.sin(ang) * (0.8 + Math.random() * 1.6),
        0x151618,
        1.0,
        1.05 + Math.random() * 0.25,
        0.95,
        3.4 + Math.random() * 1.6
      );
      w.bounce = 0.48 + Math.random() * 0.18;
      w.trailsSmoke = i < 2;
      w.trailTimer = Math.random() * 0.08;
      w.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      w.rotVel.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 18
      );
    }

    const plateCount = 6 + Math.floor(Math.random() * 5);
    const hullColors = isAA
      ? [0x3a3425, 0x26241f, 0x453b28, 0x1d1b18]
      : [0x2f3822, 0x22281c, 0x3c3424, 0x1a1c19];
    for (let i = 0; i < plateCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const bias = 1 + Math.max(0, Math.cos(ang - blowoutAng)) * 0.5;
      const speed = (10 + Math.random() * 24) * bias * blastScale;
      const vy = (12 + Math.random() * 24) * blastScale;
      const plate = spawnFromPool(
        plateDebrisPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 2.4,
        pos.y + 1.4 + Math.random() * 1.8,
        pos.z + (Math.random() - 0.5) * 2.4,
        hullColors[i % hullColors.length],
        1.0,
        0.75 + Math.random() * 0.65,
        0.65,
        3.0 + Math.random() * 1.5
      );
      plate.scaleAxis.set(
        0.7 + Math.random() * 0.8,
        0.8 + Math.random() * 0.6,
        0.7 + Math.random() * 0.9
      );
      plate.bounce = 0.28 + Math.random() * 0.25;
      plate.trailsSmoke = i < 3;
      plate.trailsFire = i === 0;
      plate.trailTimer = Math.random() * 0.06;
      plate.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      plate.rotVel.set(
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20
      );
    }

    const chunkCount = 9 + Math.floor(Math.random() * 6);
    for (let i = 0; i < chunkCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const mortar = Math.random() < 0.35;
      const speed = (mortar ? 5 + Math.random() * 12 : 11 + Math.random() * 22) * blastScale;
      const vy = (mortar ? 24 + Math.random() * 16 : 12 + Math.random() * 16) * blastScale;
      const chunk = spawnFromPool(
        truckDebrisPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 2.6,
        pos.y + 1.5 + Math.random() * 1.6,
        pos.z + (Math.random() - 0.5) * 2.6,
        hullColors[Math.floor(Math.random() * hullColors.length)],
        1.0,
        0.65 + Math.random() * 0.75,
        0.55,
        3.0 + Math.random() * 1.8
      );
      chunk.scaleAxis.set(
        0.55 + Math.random() * 1.0,
        0.5 + Math.random() * 0.9,
        0.6 + Math.random() * 1.1
      );
      chunk.bounce = 0.26 + Math.random() * 0.28;
      chunk.trailsSmoke = i < 5;
      chunk.trailsFire = i < 2;
      chunk.trailTimer = Math.random() * 0.06;
      chunk.velocity.set(Math.cos(ang) * speed, vy, Math.sin(ang) * speed);
      chunk.rotVel.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );
    }

    const shardCount = 14 + Math.floor(Math.random() * 12);
    for (let i = 0; i < shardCount; i++) {
      const isChip = !isAA && i < Math.floor(shardCount * 0.55);
      const angle = Math.random() * Math.PI * 2;
      const speed = (10 + Math.random() * 28) * blastScale;
      const shard = spawnFromPool(
        shardPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 1.8,
        pos.y + 2.0 + Math.random() * 1.6,
        pos.z + (Math.random() - 0.5) * 1.8,
        isChip ? 0x4dff91 : Math.random() < 0.5 ? 0xff7a28 : 0xffbe3b,
        1.0,
        isChip ? 0.95 + Math.random() * 0.45 : 0.6 + Math.random() * 0.6,
        0.25,
        1.8 + Math.random() * 1.3
      );
      shard.bounce = 0.35 + Math.random() * 0.25;
      shard.velocity.set(
        Math.cos(angle) * speed,
        (14 + Math.random() * 24) * blastScale,
        Math.sin(angle) * speed
      );
      shard.rotVel.set(
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 22
      );
    }

    const smokeCount = 9 + Math.floor(Math.random() * 6);
    for (let i = 0; i < smokeCount; i++) {
      const sm = spawnSmoke(
        pos.x + (Math.random() - 0.5) * 5.8,
        pos.y + 2.0 + i * (1.1 + Math.random() * 0.7),
        pos.z + (Math.random() - 0.5) * 5.8,
        (2.0 + Math.random() * 2.1) * blastScale,
        true,
        3.8 + Math.random() * 2.2,
        (4.2 + i * 1.25 + Math.random() * 3.0) * blastScale,
        i < 4
      );
      sm.velocity.x += leanX * 0.45;
      sm.velocity.z += leanZ * 0.45;
    }

    const dustCount = 4 + Math.floor(Math.random() * 4);
    for (let i = 0; i < dustCount; i++) {
      const ang = (i / dustCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.8;
      const dust = spawnSmoke(
        pos.x + Math.cos(ang) * (2.5 + Math.random() * 2.5),
        pos.y + 1.0 + Math.random() * 0.8,
        pos.z + Math.sin(ang) * (2.5 + Math.random() * 2.5),
        (1.7 + Math.random() * 1.3) * blastScale,
        false,
        2.0 + Math.random() * 1.2,
        0.5
      );
      const dSpd = (8 + Math.random() * 9) * blastScale;
      dust.velocity.x = Math.cos(ang) * dSpd;
      dust.velocity.z = Math.sin(ang) * dSpd;
      dust.velocity.y = 1.6 + Math.random() * 3.2;
      dust.drag = 1.4 + Math.random() * 0.6;
    }

    const cookCount = 1 + Math.floor(Math.random() * 3);
    let delay = 0.25 + Math.random() * 0.35;
    for (let c = 0; c < cookCount && cookOffs.length < 10; c++) {
      cookOffs.push({
        pos: new THREE.Vector3(
          pos.x + (Math.random() - 0.5) * 4.5,
          pos.y,
          pos.z + (Math.random() - 0.5) * 4.5
        ),
        timer: delay,
        isAA,
        scale: 0.65 + Math.random() * 0.55,
      });
      delay += 0.28 + Math.random() * 0.52;
    }
  }

  function spawnBalloonExplosion(pos) {
    triggerBlastLight(pos, 42, 0.55);
    const burst = spawnFromPool(
      blastGlowPool,
      'flash',
      pos.x,
      pos.y + 18,
      pos.z,
      0xf2f7ff,
      0.98,
      14.0,
      58.0,
      0.42
    );
    burst.easeOut = true;
    burst.velocity.set(0, 4.0, 0);

    const ring = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 16,
      pos.z,
      0xffcc88,
      0.92,
      8.0,
      68.0,
      0.85
    );
    ring.velocity.set(0, 0, 0);

    for (let i = 0; i < 8; i++) {
      const ox = (Math.random() - 0.5) * 18;
      const oy = 4 + Math.random() * 28;
      const oz = (Math.random() - 0.5) * 18;
      const fb = spawnFromPool(
        fireCloudPool,
        'fire',
        pos.x + ox,
        pos.y + oy,
        pos.z + oz,
        0xfff2c6,
        0.95,
        7.0 + Math.random() * 4.5,
        24.0 + Math.random() * 10.0,
        0.9 + Math.random() * 0.45,
        true
      );
      fb.easeOut = true;
      fb.drag = 1.4;
      fb.velocity.set(ox * 1.4, 4 + Math.random() * 8, oz * 1.4);
    }

    for (let i = 0; i < 22; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 14 + Math.random() * 28;
      const shard = spawnFromPool(
        shardPool,
        'debris',
        pos.x + (Math.random() - 0.5) * 14,
        pos.y + 12 + Math.random() * 24,
        pos.z + (Math.random() - 0.5) * 14,
        i % 3 === 0 ? 0x1e4080 : 0xf4f7fc,
        1.0,
        1.4 + Math.random() * 1.4,
        0.4,
        2.2 + Math.random() * 1.1
      );
      shard.velocity.set(Math.cos(ang) * spd, (Math.random() - 0.3) * 22, Math.sin(ang) * spd);
      shard.rotVel.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );
    }
  }

  function spawnCrashExplosion(pos) {
    triggerBlastLight(pos, 26, 0.42);
    const fb = spawnFromPool(
      fireballPool,
      'flash',
      pos.x,
      pos.y + 1.5,
      pos.z,
      0xfff4c2,
      0.98,
      2.4,
      15.0,
      0.95,
      true
    );
    fb.velocity.set(0, 5.5, 0);

    const ring = spawnFromPool(
      shockRingPool,
      'flash',
      pos.x,
      pos.y + 0.5,
      pos.z,
      0xffb84d,
      0.88,
      2.0,
      24.0,
      0.78
    );
    ring.velocity.set(0, 0, 0);

    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 10 + Math.random() * 20;
      const shard = spawnFromPool(
        shardPool,
        'debris',
        pos.x,
        pos.y + 1.8,
        pos.z,
        i % 3 === 0 ? 0xff7033 : 0x262628,
        1.0,
        0.95,
        0.3,
        1.6 + Math.random() * 0.7
      );
      shard.velocity.set(
        Math.cos(angle) * speed,
        12 + Math.random() * 18,
        Math.sin(angle) * speed
      );
      shard.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
    }

    for (let i = 0; i < 6; i++) {
      spawnSmoke(
        pos.x + (Math.random() - 0.5) * 3.5,
        pos.y + 1.4 + i * 0.65,
        pos.z + (Math.random() - 0.5) * 3.5,
        2.0 + Math.random() * 1.3,
        true,
        2.4
      );
    }
  }

  function spawnCollisionSparks(pos, intensity = 0.6) {
    spawnImpactSparks(pos, 0.7 + intensity * 0.9);
  }

  function spawnWreckSmoke(pos) {
    spawnSmoke(
      pos.x + (Math.random() - 0.5) * 1.2,
      pos.y + 0.8,
      pos.z + (Math.random() - 0.5) * 1.2,
      1.35,
      true,
      2.0
    );
  }

  function update(dt, playerPos) {
    for (let i = 0; i < blastLights.length; i++) {
      const bl = blastLights[i];
      if (bl.light.intensity > 0) {
        bl.age += dt;
        const frac = Math.min(1, bl.age / bl.maxAge);
        bl.light.intensity = bl.peak * (1 - frac) * (1 - frac);
      }
    }

    for (let i = cookOffs.length - 1; i >= 0; i--) {
      const co = cookOffs[i];
      co.timer -= dt;
      if (co.timer <= 0) {
        const sc = co.scale || 1.0;
        triggerBlastLight(co.pos, 26 * sc, 0.34);
        const coGlow = spawnFromPool(
          blastGlowPool,
          'flash',
          co.pos.x,
          co.pos.y + 2.0,
          co.pos.z,
          0xfff3c8,
          0.95,
          4.5 * sc,
          22.0 * sc,
          0.2 + Math.random() * 0.08
        );
        coGlow.easeOut = true;
        coGlow.velocity.set(0, 2.5, 0);

        const coLobes = 3 + Math.floor(Math.random() * 4);
        for (let j = 0; j < coLobes; j++) {
          const ox = (Math.random() - 0.5) * 3.4;
          const oz = (Math.random() - 0.5) * 3.4;
          const fb = spawnFromPool(
            fireCloudPool,
            'fire',
            co.pos.x + ox,
            co.pos.y + 1.5 + j * 0.55,
            co.pos.z + oz,
            0xfff4c2,
            0.94,
            (3.2 + Math.random() * 2.0) * sc,
            (12.0 + Math.random() * 6.5) * sc,
            0.65 + Math.random() * 0.4,
            true
          );
          fb.easeOut = true;
          fb.drag = 1.7 + Math.random() * 0.6;
          fb.spinSpeed = (Math.random() - 0.5) * 2.4;
          fb.velocity.set(ox * 3.0, (8.5 + Math.random() * 8.5) * sc, oz * 3.0);
        }
        spawnBlastSparks(co.pos, 10 + Math.floor(Math.random() * 12), 0.85 * sc);
        for (let j = 0; j < 3; j++) {
          spawnSmoke(
            co.pos.x + (Math.random() - 0.5) * 3.4,
            co.pos.y + 2.2 + j * 1.1,
            co.pos.z + (Math.random() - 0.5) * 3.4,
            (1.6 + Math.random() * 1.2) * sc,
            true,
            2.6 + Math.random() * 1.0,
            3.8 * sc
          );
        }
        const extraChunks = 2 + Math.floor(Math.random() * 3);
        for (let j = 0; j < extraChunks; j++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = (9 + Math.random() * 18) * sc;
          const c = spawnFromPool(
            j % 2 === 0 ? plateDebrisPool : truckDebrisPool,
            'debris',
            co.pos.x,
            co.pos.y + 1.6,
            co.pos.z,
            co.isAA ? 0x353023 : 0x2a3120,
            1.0,
            (0.65 + Math.random() * 0.55) * sc,
            0.55,
            2.6 + Math.random() * 1.2
          );
          c.trailsSmoke = true;
          c.trailsFire = j === 0;
          c.bounce = 0.3 + Math.random() * 0.25;
          c.velocity.set(Math.cos(ang) * spd, (14 + Math.random() * 16) * sc, Math.sin(ang) * spd);
          c.rotVel.set(
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18
          );
        }
        for (let j = 0; j < 7; j++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = (8 + Math.random() * 16) * sc;
          const shard = spawnFromPool(
            shardPool,
            'debris',
            co.pos.x,
            co.pos.y + 1.8,
            co.pos.z,
            co.isAA ? 0xff9a3c : 0x4dff91,
            1.0,
            0.9,
            0.25,
            1.2 + Math.random() * 0.5
          );
          shard.velocity.set(Math.cos(ang) * spd, 12 + Math.random() * 14, Math.sin(ang) * spd);
          shard.rotVel.set(
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 18
          );
        }
        if (onExplosionAudio && playerPos) {
          onExplosionAudio(playerPos.distanceTo(co.pos));
        }
        cookOffs.splice(i, 1);
      }
    }

    for (let i = activeParticles.length - 1; i >= 0; i--) {
      const p = activeParticles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        const lastP = activeParticles.pop();
        if (i < activeParticles.length) {
          activeParticles[i] = lastP;
        }
        continue;
      }
      const t = p.age / p.maxAge;
      if (p.blackbody) {
        if (t < 0.22) {
          p.mat.color.copy(bbHot).lerp(bbMid, t / 0.22);
        } else if (t < 0.58) {
          p.mat.color.copy(bbMid).lerp(bbOrange, (t - 0.22) / 0.36);
        } else {
          p.mat.color.copy(bbOrange).lerp(bbCoal, (t - 0.58) / 0.42);
        }
      } else if (p.type === 'smoke') {
        if (p.smokeDark) {
          if (p.emberLit && t < 0.22) {
            p.mat.color.copy(smokeEmberCol).lerp(smokeSootCol, t / 0.22);
          } else {
            const hazeT = Math.max(0, (t - 0.38) / 0.62);
            p.mat.color.copy(smokeSootCol).lerp(smokeHazeCol, hazeT * 0.85);
          }
        } else {
          p.mat.color.copy(dustStartCol).lerp(dustEndCol, t);
        }
      }
      if (p.drag > 0) {
        const damp = Math.exp(-p.drag * dt);
        p.velocity.x *= damp;
        p.velocity.z *= damp;
        if (p.type === 'fire' || p.type === 'smoke') {
          p.velocity.y *= Math.exp(-p.drag * 0.38 * dt);
        }
      }
      if (p.type === 'smoke') {
        p.velocity.x += (3.2 - p.velocity.x) * Math.min(1, 0.35 * dt);
        p.velocity.z += (-1.6 - p.velocity.z) * Math.min(1, 0.35 * dt);
      }
      if (p.type === 'debris' || p.type === 'spark') {
        p.velocity.y -= (p.type === 'spark' ? 32 : 28) * dt;
        p.mesh.position.addScaledVector(p.velocity, dt);
        if (p.type === 'spark') {
          _tmpNext.copy(p.mesh.position).add(p.velocity);
          p.mesh.lookAt(_tmpNext);
        } else {
          p.mesh.rotation.x += p.rotVel.x * dt;
          p.mesh.rotation.y += p.rotVel.y * dt;
          p.mesh.rotation.z += p.rotVel.z * dt;
          if (p.trailsSmoke && t < 0.72) {
            p.trailTimer -= dt;
            if (p.trailTimer <= 0) {
              p.trailTimer = 0.055 + Math.random() * 0.04;
              spawnSmoke(
                p.mesh.position.x,
                p.mesh.position.y,
                p.mesh.position.z,
                0.55 + (1 - t) * 0.35,
                true,
                0.85 + Math.random() * 0.4,
                0.5
              );
              if (p.trailsFire && t < 0.45) {
                const tf = spawnFromPool(
                  fireCloudPool,
                  'fire',
                  p.mesh.position.x,
                  p.mesh.position.y,
                  p.mesh.position.z,
                  0xffa832,
                  0.8,
                  1.1,
                  2.6,
                  0.28,
                  true
                );
                tf.easeOut = true;
                tf.velocity.set(0, 1.5, 0);
              }
            }
          }
        }
        if (p.mesh.position.y < MAX_TERRAIN_OBSTACLE_Y) {
          const gy = getGroundHeight(p.mesh.position.x, p.mesh.position.z) + 0.15;
          if (p.mesh.position.y < gy) {
            p.mesh.position.y = gy;
            const bounce = p.bounce || 0.35;
            p.velocity.y = Math.abs(p.velocity.y) * (p.type === 'spark' ? 0.42 : bounce);
            p.velocity.x *= 0.68;
            p.velocity.z *= 0.68;
            if (p.type === 'debris') {
              p.rotVel.x += (Math.random() - 0.5) * 6;
              p.rotVel.z += (Math.random() - 0.5) * 6;
            }
          }
        }
      } else {
        p.mesh.position.addScaledVector(p.velocity, dt);
        if (p.isSprite && p.spinSpeed !== 0) {
          p.mat.rotation += p.spinSpeed * dt;
        }
      }
      const scaleT = p.easeOut ? 1 - Math.pow(1 - t, 3) : t;
      const s = p.startScale + (p.endScale - p.startScale) * scaleT;
      if (p.scaleAxis && !p.isSprite) {
        p.mesh.scale.set(s * p.scaleAxis.x, s * p.scaleAxis.y, s * p.scaleAxis.z);
      } else {
        p.mesh.scale.setScalar(s);
      }
      const fadeInMul = p.fadeIn ? Math.min(1, t / 0.14) : 1;
      const fadeOutMul =
        p.type === 'fire'
          ? Math.pow(1 - t, 1.35)
          : p.type === 'smoke'
            ? Math.pow(1 - t, 1.55)
            : 1 - t;
      p.mat.opacity = p.startOpacity * fadeInMul * fadeOutMul;
    }
  }

  function reset() {
    for (let i = 0; i < activeParticles.length; i++) {
      const p = activeParticles[i];
      p.active = false;
      p.mesh.visible = false;
    }
    activeParticles.length = 0;
    for (let i = 0; i < craterPool.length; i++) {
      craterPool[i].mesh.visible = false;
    }
    craterCursor = 0;
    for (let i = 0; i < blastLights.length; i++) {
      blastLights[i].light.intensity = 0;
    }
    cookOffs.length = 0;
  }

  function dispose() {
    reset();
    scene.remove(vfxRoot);
    for (let i = 0; i < blastLights.length; i++) blastLights[i].light.dispose();
    for (let i = 0; i < allGeos.length; i++) allGeos[i].dispose();
    for (let i = 0; i < allMaterials.length; i++) allMaterials[i].dispose();
  }

  return {
    spawnSmoke,
    spawnWreckFlame,
    spawnBlastSparks,
    spawnMuzzleFlash,
    spawnImpactSparks,
    spawnSandGeyser,
    spawnScorchCrater,
    spawnTruckExplosion,
    spawnBalloonExplosion,
    spawnCrashExplosion,
    spawnCollisionSparks,
    spawnWreckSmoke,
    triggerBlastLight,
    update,
    reset,
    dispose,
  };
}
