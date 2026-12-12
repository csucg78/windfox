import * as THREE from 'three';
import { ASSETS, LAIR_OUTER_RADIUS, LAIR_RIM_Y, LAIR_SCALE } from '../core/constants.js';
import { cloneGltfSceneWithMaterials, disposeObject3D, loadGltfCached } from '../core/assets.js';
import { SUN_DIRECTION } from './sky.js';
import {
  applyMonumentAtmosphericShader,
  fbm,
  hash2D,
  sampleMonumentRockColor,
  smoothstep,
} from './worldUtils.js';

function applyMonumentValleyExteriorStyle(mesh, exteriorMat) {
  if (!mesh.geometry || !mesh.geometry.attributes || !mesh.geometry.attributes.position) return;
  const geo = mesh.geometry.clone();
  const pos = geo.attributes.position;
  const vertCount = pos.count;
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const isRim = mesh.name === 'Lair_Mesa_Chimney_Rim';

  mesh.updateMatrixWorld(true);
  for (let i = 0; i < vertCount; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    sampleMonumentRockColor(v.x, v.y, v.z, c, { darkenInnerRim: isRim });
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    uvs[i * 2] = (Math.atan2(v.z, v.x) / (Math.PI * 2) + 0.5) * 6.0;
    uvs[i * 2 + 1] = v.y / 32.0;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  mesh.geometry = geo;
  mesh.material = exteriorMat;
}

function addLairTalusApronAndOutcrops(lairGroup, exteriorMat, sampleDesertHeight, outcropColliders) {
  const segs = 56;
  const rings = 10;
  const totalVerts = segs * rings;
  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];
  const c = new THREE.Color();

  for (let r = 0; r < rings; r++) {
    const u = r / (rings - 1);
    for (let s = 0; s < segs; s++) {
      const theta = (s / segs) * Math.PI * 2;
      const harmonic =
        Math.sin(theta * 5 + 0.8) * 6.5 +
        Math.cos(theta * 9 - 1.3) * 3.8 +
        Math.sin(theta * 13 + 2.4) * 1.9;
      const innerR = 45.5 + harmonic * 0.42;
      const outerR = 104 + harmonic * 1.25;
      const rad = innerR + (outerR - innerR) * u;

      const wx = Math.cos(theta) * rad;
      const wz = Math.sin(theta) * rad;
      const groundY = sampleDesertHeight(wx, wz);

      const profile = Math.pow(1 - u, 1.85);
      const ridgeDetail = (fbm(wx * 0.045 + 3.1, wz * 0.045 - 2.4, 2) - 0.5) * 3.6 * profile;
      const wy =
        u === rings - 1
          ? groundY - 1.6
          : groundY - 0.35 + profile * (18.5 + harmonic * 0.35) + ridgeDetail;

      const idx = r * segs + s;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = wz;

      sampleMonumentRockColor(wx, Math.max(0, wy), wz, c);
      const cliffFlankAo = 0.84 + 0.16 * smoothstep(0.0, 0.24, u);
      const gullyShade = 1.0 - Math.max(0, -harmonic / 12.0) * 0.16;
      const baseSeamAo = 1.0 - smoothstep(0.55, 0.94, u) * 0.16;
      const ao = cliffFlankAo * gullyShade * baseSeamAo;
      colors[idx * 3] = c.r * ao;
      colors[idx * 3 + 1] = c.g * ao;
      colors[idx * 3 + 2] = c.b * ao;
      uvs[idx * 2] = (s / segs) * 8.0;
      uvs[idx * 2 + 1] = u * 2.5;
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const nextS = (s + 1) % segs;
      const a = r * segs + s;
      const b = r * segs + nextS;
      const d = (r + 1) * segs + s;
      const e = (r + 1) * segs + nextS;
      indices.push(a, d, b, b, d, e);
    }
  }

  const apronGeo = new THREE.BufferGeometry();
  apronGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  apronGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  apronGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  apronGeo.setIndex(indices);
  apronGeo.computeVertexNormals();

  const apronMesh = new THREE.Mesh(apronGeo, exteriorMat);
  apronMesh.matrixAutoUpdate = false;
  apronMesh.updateMatrix();
  lairGroup.add(apronMesh);

  const outcropBaseGeo = new THREE.IcosahedronGeometry(1, 2);
  const boulderSpecs = [
    { angle: 0.25, dist: 76, sx: 14, sy: 9.5, sz: 10 },
    { angle: 0.88, dist: 84, sx: 11, sy: 6.5, sz: 8.5 },
    { angle: 1.48, dist: 72, sx: 16, sy: 12.0, sz: 11 },
    { angle: 2.05, dist: 92, sx: 9.5, sy: 5.5, sz: 7.5 },
    { angle: 2.68, dist: 78, sx: 15, sy: 10.5, sz: 12 },
    { angle: 3.35, dist: 86, sx: 12, sy: 7.0, sz: 9.0 },
    { angle: 3.92, dist: 74, sx: 14, sy: 11.0, sz: 10 },
    { angle: 4.55, dist: 95, sx: 10, sy: 5.2, sz: 8.0 },
    { angle: 5.18, dist: 80, sx: 13.5, sy: 8.5, sz: 10.5 },
    { angle: 5.82, dist: 88, sx: 11.5, sy: 6.2, sz: 8.5 },
  ];

  const v = new THREE.Vector3();
  const createdGeometries = [apronGeo];
  for (let i = 0; i < boulderSpecs.length; i++) {
    const spec = boulderSpecs[i];
    const wx = Math.cos(spec.angle) * spec.dist;
    const wz = Math.sin(spec.angle) * spec.dist;
    const gy = sampleDesertHeight(wx, wz);

    const bGeo = outcropBaseGeo.clone();
    const bPos = bGeo.attributes.position;
    const bCols = new Float32Array(bPos.count * 3);
    for (let j = 0; j < bPos.count; j++) {
      v.fromBufferAttribute(bPos, j);
      const crag = 0.85 + 0.3 * hash2D(Math.round(v.x * 11 + i * 7), Math.round(v.z * 11 - i * 5));
      v.x *= spec.sx * crag;
      v.y = (v.y > 0.35 ? 0.35 + (v.y - 0.35) * 0.45 : v.y) * spec.sy;
      v.z *= spec.sz * crag;
      bPos.setXYZ(j, v.x, v.y, v.z);

      sampleMonumentRockColor(wx + v.x, Math.max(0, gy + v.y + spec.sy * 0.35), wz + v.z, c);
      const bAo = 0.76 + 0.24 * smoothstep(-spec.sy * 0.5, spec.sy * 0.35, v.y);
      bCols[j * 3] = c.r * bAo;
      bCols[j * 3 + 1] = c.g * bAo;
      bCols[j * 3 + 2] = c.b * bAo;
    }
    bGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));
    bGeo.computeVertexNormals();
    createdGeometries.push(bGeo);

    const boulder = new THREE.Mesh(bGeo, exteriorMat);
    const by = gy + spec.sy * 0.22;
    const yaw = spec.angle * 1.7 + i;
    boulder.position.set(wx, by, wz);
    boulder.rotation.y = yaw;
    boulder.matrixAutoUpdate = false;
    boulder.updateMatrix();
    lairGroup.add(boulder);

    if (outcropColliders) {
      outcropColliders.push({
        x: wx,
        y: by,
        z: wz,
        rx: spec.sx * 0.92,
        ry: spec.sy * 0.78,
        rz: spec.sz * 0.92,
        cosY: Math.cos(yaw),
        sinY: Math.sin(yaw),
      });
    }
  }
  outcropBaseGeo.dispose();
  return createdGeometries;
}

function createLairVolumetricBeamMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uColorCore: { value: new THREE.Color(0x9ec8f2) },
      uColorMist: { value: new THREE.Color(0x3a6ea8) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vLocalY;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vLocalY = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColorCore;
      uniform vec3 uColorMist;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vLocalY;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float edge = pow(abs(dot(normalize(vWorldNormal), viewDir)), 1.65);

        float h = clamp(vLocalY / 44.0, 0.0, 1.0);
        float bottomFade = smoothstep(0.0, 0.14, h);
        float topFade = 1.0 - smoothstep(0.76, 1.0, h);
        float heightProfile = mix(0.42, 1.0, smoothstep(0.05, 0.65, h)) * bottomFade * topFade;

        float wispA = sin(vWorldPos.x * 0.28 + uTime * 0.35 + vWorldPos.y * 0.16) * 0.5 + 0.5;
        float wispB = sin(vWorldPos.z * 0.34 - uTime * 0.24 + vWorldPos.y * 0.22) * 0.5 + 0.5;
        float mist = 0.72 + 0.28 * (wispA * 0.6 + wispB * 0.4);

        vec3 col = mix(uColorMist, uColorCore, edge * 0.72 + h * 0.22);
        float alpha = edge * heightProfile * mist * 0.26 * uIntensity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Builds the hidden volcanic Airwolf Lair cavern, skylight beam, helipad markings,
 * exterior Monument Valley sandstone skirt/boulders, and analytical chimney collision API.
 */
export function createAirwolfLair(
  scene,
  sampleDesertHeight,
  surfaceTextures = null,
  aerialFogUniforms = null
) {
  const lairGroup = new THREE.Group();
  scene.add(lairGroup);

  const ringGeo = new THREE.RingGeometry(5.5, 6.1, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x8e7c62,
    roughness: 0.96,
    metalness: 0.0,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  ring.receiveShadow = true;
  ring.matrixAutoUpdate = false;
  ring.updateMatrix();
  lairGroup.add(ring);

  const tickGeo = new THREE.BoxGeometry(0.42, 0.03, 1.3);
  const tickMat = new THREE.MeshStandardMaterial({
    color: 0x6f7a72,
    roughness: 0.95,
    metalness: 0.0,
  });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const tick = new THREE.Mesh(tickGeo, tickMat);
    tick.position.set(Math.sin(a) * 6.5, 0.05, Math.cos(a) * 6.5);
    tick.rotation.y = a;
    tick.receiveShadow = true;
    tick.matrixAutoUpdate = false;
    tick.updateMatrix();
    lairGroup.add(tick);
  }

  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0, 0);
  lairGroup.add(spotTarget);

  const spotLight = new THREE.SpotLight(0xffefd6, 108, 60, 0.34, 0.58, 1.0);
  spotLight.position.set(0, 34, 0);
  spotLight.target = spotTarget;
  spotLight.castShadow = true;
  spotLight.shadow.mapSize.set(1024, 1024);
  spotLight.shadow.camera.near = 12;
  spotLight.shadow.camera.far = 42;
  spotLight.shadow.bias = -0.0004;
  spotLight.shadow.normalBias = 0.03;
  lairGroup.add(spotLight);

  const mistTarget = new THREE.Object3D();
  mistTarget.position.set(0, 1.0, 2.0);
  lairGroup.add(mistTarget);

  const mistLight = new THREE.SpotLight(0x3a78bd, 28, 54, 0.88, 0.92, 1.1);
  mistLight.position.set(-10, 22, -6);
  mistLight.target = mistTarget;
  lairGroup.add(mistLight);

  const beamMat = createLairVolumetricBeamMaterial();

  const cliffTex = surfaceTextures ? surfaceTextures.cliff : null;
  const exteriorSandstoneMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: cliffTex ? cliffTex.map : null,
    normalMap: cliffTex ? cliffTex.normalMap : null,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  applyMonumentAtmosphericShader(exteriorSandstoneMat, aerialFogUniforms || SUN_DIRECTION, {
    dualFreqDetail: true,
  });

  const outcropColliders = [];
  const proceduralGeometries = [
    ringGeo,
    tickGeo,
    ...addLairTalusApronAndOutcrops(
      lairGroup,
      exteriorSandstoneMat,
      sampleDesertHeight,
      outcropColliders
    ),
  ];
  const clonedExteriorGeometries = [];
  let loadedModel = null;
  let disposed = false;

  const lairInfo = {
    group: lairGroup,
    centerX: 0,
    centerZ: 0,
    floorY: 0,
    rimY: LAIR_RIM_Y,
    outerRadius: LAIR_OUTER_RADIUS,
    loaded: false,
    getInnerRadius(y) {
      if (y <= 10) return 24.0;
      const t = Math.max(0, Math.min(1, (y - 10) / 14));
      return 24.0 + (12.4 - 24.0) * t;
    },
    isInside(pos) {
      return Math.hypot(pos.x - this.centerX, pos.z - this.centerZ) < 42 && pos.y < 50.0;
    },
    checkOutcropCollision(x, y, z, radius, outHit) {
      const dxC = x - this.centerX;
      const dzC = z - this.centerZ;
      const rSq = dxC * dxC + dzC * dzC;
      if (rSq < 56 * 56 || rSq > 118 * 118) return false;

      for (let i = 0; i < outcropColliders.length; i++) {
        const b = outcropColliders[i];
        const dx = x - b.x;
        const dy = y - b.y;
        const dz = z - b.z;
        const lx = dx * b.cosY - dz * b.sinY;
        const lz = dx * b.sinY + dz * b.cosY;
        const rx = b.rx + radius;
        const ry = b.ry + radius;
        const rz = b.rz + radius;
        const ex = lx / rx;
        const ey = dy / ry;
        const ez = lz / rz;
        if (ex * ex + ey * ey + ez * ez < 1.0) {
          const glx = lx / (rx * rx);
          const gly = dy / (ry * ry);
          const glz = lz / (rz * rz);
          const wnx = glx * b.cosY + glz * b.sinY;
          const wnz = -glx * b.sinY + glz * b.cosY;
          const gLen = Math.hypot(wnx, gly, wnz);
          outHit.hit = true;
          outHit.reason = 'ROCK OUTCROP IMPACT';
          if (gLen > 1e-4) {
            outHit.nx = wnx / gLen;
            outHit.ny = gly / gLen;
            outHit.nz = wnz / gLen;
          } else {
            outHit.nx = 0;
            outHit.ny = 1;
            outHit.nz = 0;
          }
          return true;
        }
      }
      return false;
    },
    /**
     * Updates cavern interior lighting & volumetric skylight shader.
     * `lairWeight` is 1.0 deep inside the Lair and 0.0 outside in the desert.
     */
    setLightingBlend(lairWeight, timeSeconds) {
      const w = Math.max(0, Math.min(1, lairWeight));
      spotLight.intensity = 108 * w;
      spotLight.castShadow = w > 0.05;
      mistLight.intensity = 28 * w;
      beamMat.uniforms.uTime.value = timeSeconds;
      beamMat.uniforms.uIntensity.value = w;
    },
    dispose() {
      disposed = true;
      scene.remove(lairGroup);
      for (let i = 0; i < proceduralGeometries.length; i++) {
        proceduralGeometries[i].dispose();
      }
      for (let i = 0; i < clonedExteriorGeometries.length; i++) {
        clonedExteriorGeometries[i].dispose();
      }
      if (loadedModel) {
        disposeObject3D(loadedModel, {
          disposeGeometries: false,
          disposeMaterials: true,
          disposeTextures: false,
        });
        loadedModel = null;
      }
      ringMat.dispose();
      tickMat.dispose();
      beamMat.dispose();
      exteriorSandstoneMat.dispose();
    },
  };

  loadGltfCached(ASSETS.LAIR_MODEL)
    .then((gltf) => {
      if (disposed) return;
      const model = cloneGltfSceneWithMaterials(gltf.scene);
      model.scale.setScalar(LAIR_SCALE);
      model.position.set(0, 0.32 * LAIR_SCALE, 0);
      model.updateMatrixWorld(true);

      model.traverse((child) => {
        if (!child.isMesh) return;

        if (child.name === 'Lair_Chimney_Sunbeam_Volume') {
          child.material = beamMat;
          child.renderOrder = 2;
          return;
        }

        if (
          child.name === 'Lair_Exterior_Mesa_Cliff' ||
          child.name === 'Lair_Mesa_Chimney_Rim'
        ) {
          applyMonumentValleyExteriorStyle(child, exteriorSandstoneMat);
          clonedExteriorGeometries.push(child.geometry);
          return;
        }

        if (child.name === 'Lair_Cavern_Floor_Disc') {
          child.scale.set(0.84, 1, 0.84);
          child.receiveShadow = true;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m) {
              m.polygonOffset = true;
              m.polygonOffsetFactor = -1;
              m.polygonOffsetUnits = -1;
              m.needsUpdate = true;
            }
          }
          return;
        }

        if (
          child.name === 'Lair_Cavern_Interior_Shell' ||
          child.name === 'Lair_Cavern_Talus_Scree' ||
          child.name.startsWith('Lair_V2_Photoscanned_WallRock_') ||
          child.name.startsWith('Lair_V8_Arch_BaseBoulder_')
        ) {
          child.receiveShadow = true;
        }

        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.name === 'MAT_Lair_V3_Halogen_Filament') {
            m.emissiveIntensity = 0.06;
            m.needsUpdate = true;
          }
          if (child.name === 'Lair_Cavern_Interior_Shell') {
            m.side = THREE.DoubleSide;
            m.needsUpdate = true;
          }
        }
      });

      loadedModel = model;
      lairGroup.add(model);
      lairGroup.updateMatrixWorld(true);
      model.traverse((c) => {
        c.matrixAutoUpdate = false;
      });
      lairGroup.matrixAutoUpdate = false;
      lairGroup.updateMatrix();
      lairInfo.loaded = true;
    })
    .catch((err) => {
      console.error(`Failed to load ${ASSETS.LAIR_MODEL}:`, err);
      lairInfo.loaded = true;
    });

  return lairInfo;
}
