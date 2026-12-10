import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createDesertTumbleweeds } from './tumbleweeds.js';
import { createDesertVehicleTracks } from './tracks.js';
import { createAerialFogUniforms, patchAerialFogShader } from './aerialFog.js';
import {
  createMonumentValleyScenery,
  createDesertSurfaceTextures,
  applyMonumentAtmosphericShader,
} from './monuments.js';

const CHUNK_SIZE = 320;
const CHUNK_SEGMENTS = 48;
const VIEW_RADIUS = 4; // 9x9 grid = 2880m x 2880m around player
const MAX_CHUNKS_PER_FRAME = 2;

function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise(x * frequency, z * frequency);
    frequency *= 2.04;
    amplitude *= 0.5;
  }

  return value;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic X centerline of the desert smuggling canyon road.
 */
export function sampleCanyonCenterX(z) {
  return Math.sin(z * 0.008) * 65 + Math.cos(z * 0.0035) * 40;
}

export function sampleEastCanyonZ(x) {
  return -210 + Math.sin(x * 0.007) * 75 + Math.cos(x * 0.0032) * 45;
}

export function sampleWestCanyonZ(x) {
  return 70 + Math.sin(x * 0.0065) * 80 - Math.cos(x * 0.003) * 50;
}

/**
 * Infinite deterministic Monument Valley / desert canyon heightfield.
 * Keeps an open central valley around (0, 0) for the Lair helipad and
 * carves North, East, and West smuggling canyon corridors through red-rock mesas.
 */
export function sampleDesertHeight(x, z) {
  const distFromCenter = Math.hypot(x, z);
  const centerClearance = smoothstep(58, 130, distFromCenter);

  // North, East, and West smuggling canyon corridors
  const northDist = Math.abs(x - sampleCanyonCenterX(z));
  const northWall = smoothstep(48, 172, northDist);
  const northFade =
    z < 0 ? 1 - smoothstep(2750, 3400, -z) : 1 - smoothstep(450, 900, distFromCenter);

  const eastFade =
    x > 80 ? smoothstep(80, 220, x) * (1 - smoothstep(2550, 3200, x)) : 0;
  const eastDist = eastFade > 0 ? Math.abs(z - sampleEastCanyonZ(x)) : 9999;
  const eastWall = eastFade > 0 ? smoothstep(44, 156, eastDist) : 1;

  const westFade =
    x < -80 ? smoothstep(80, 220, -x) * (1 - smoothstep(2550, 3200, -x)) : 0;
  const westDist = westFade > 0 ? Math.abs(z - sampleWestCanyonZ(x)) : 9999;
  const westWall = westFade > 0 ? smoothstep(44, 156, westDist) : 1;

  // Infinite wide desert basins & canyon corridors
  const corridorCut = Math.max(
    (1 - northWall) * northFade,
    (1 - eastWall) * eastFade,
    (1 - westWall) * westFade
  );
  const wallBlend = Math.max(northFade, eastFade, westFade);
  let canyonMask = 1 - corridorCut;
  if (wallBlend < 1) {
    const basinNoise = fbm(x * 0.0018 + 31.7, z * 0.0018 - 19.4, 3);
    const infiniteBasin = smoothstep(0.38, 0.58, basinNoise);
    canyonMask = infiniteBasin + (canyonMask - infiniteBasin) * wallBlend;
  }

  // Smooth graded roadbed along canyon centerlines so trucks never climb dunes or cliffs
  const roadMinDist = Math.min(
    z < 40 && z > -2800 ? northDist : 9999,
    eastFade > 0.5 ? eastDist : 9999,
    westFade > 0.5 ? westDist : 9999
  );
  const roadGrade = smoothstep(14, 34, roadMinDist);

  // Expansive flat Monument Valley floor with gentle sandy undulations
  const floorDunes = (fbm(x * 0.011 + 11.3, z * 0.011 - 4.7, 3) - 0.5) * 6.5;
  const floorTerm = floorDunes * 0.32 * smoothstep(52, 95, distFromCenter) * (0.18 + 0.82 * roadGrade);

  if (centerClearance <= 0 || canyonMask <= 0) {
    return floorTerm;
  }

  // Monument Valley stepped flat-topped red-rock mesas (concave talus apron -> sheer cliff -> flat cap)
  const mesaRaw = fbm(x * 0.0052 - 3.2, z * 0.0052 + 7.9, 4);
  const mesaMask = smoothstep(0.47, 0.63, mesaRaw);
  // Concave talus base jumping steeply into a flat-topped caprock plateau
  const talusCliff =
    mesaMask < 0.35
      ? Math.pow(mesaMask / 0.35, 1.45) * 0.28
      : mesaMask < 0.72
        ? 0.28 + smoothstep(0.35, 0.72, mesaMask) * 0.64
        : 0.92 + ((mesaMask - 0.72) / 0.28) * 0.08;
  const mesaStep = Math.floor(talusCliff * 4.0 + 0.15) / 4.0;
  const mesaHeight = (talusCliff * 0.74 + mesaStep * 0.26) * 94;

  // Fine sandstone ledges & scree ridges along slopes
  const detail = (fbm(x * 0.035 + 2.1, z * 0.035 + 5.4, 2) - 0.5) * 4.2;

  return floorTerm + centerClearance * canyonMask * (mesaHeight + detail);
}

export const SUN_DIRECTION = new THREE.Vector3(240, 175, -1250).normalize();

function createSunsetSkyMaterial(fogColor) {
  const sunRight = new THREE.Vector3(0, 1, 0).cross(SUN_DIRECTION).normalize();
  const sunUp = new THREE.Vector3().crossVectors(SUN_DIRECTION, sunRight);
  const sunXZ = new THREE.Vector2(SUN_DIRECTION.x, SUN_DIRECTION.z).normalize();

  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uSunRight: { value: sunRight },
      uSunUp: { value: sunUp },
      uSunXZ: { value: sunXZ },
      uTime: { value: 0 },
      uFogColor: { value: new THREE.Color(fogColor) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = clipPos.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunRight;
      uniform vec3 uSunUp;
      uniform vec2 uSunXZ;
      uniform float uTime;
      uniform vec3 uFogColor;
      varying vec3 vDir;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float hash13(vec3 p3) {
        p3 = fract(p3 * 0.1031);
        p3 += dot(p3, p3.zyx + 31.32);
        return fract((p3.x + p3.y) * p3.z);
      }

      float valueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash12(i);
        float b = hash12(i + vec2(1.0, 0.0));
        float c = hash12(i + vec2(0.0, 1.0));
        float d = hash12(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm2(vec2 p) {
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        float v = 0.52 * valueNoise(p);
        p = rot * p * 2.07 + vec2(17.3, 9.2);
        return v + 0.26 * valueNoise(p);
      }

      float fbm3(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          val += amp * valueNoise(p);
          p = rot * p * 2.07 + vec2(17.3, 9.2);
          amp *= 0.5;
        }
        return val;
      }

      float fbm4(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          val += amp * valueNoise(p);
          p = rot * p * 2.07 + vec2(17.3, 9.2);
          amp *= 0.5;
        }
        return val;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;
        float sunDot = clamp(dot(dir, uSunDir), -1.0, 1.0);
        float sunCos = max(sunDot, 0.0);

        // Azimuth alignment relative to the setting sun on the horizon
        vec2 dirXZ = length(dir.xz) > 0.0001 ? normalize(dir.xz) : vec2(0.0, -1.0);
        float sunHoriz = max(dot(dirXZ, uSunXZ), 0.0);
        float sunHorizBroad = pow(0.5 + 0.5 * dot(dirXZ, uSunXZ), 1.8);

        // 1. Rayleigh & directional sunset sky dome (linear HDR)
        vec3 zenithCol = vec3(0.008, 0.010, 0.048);
        vec3 upperDuskCol = vec3(0.042, 0.020, 0.110);
        vec3 midRoseCol = vec3(0.24, 0.055, 0.16);
        vec3 horizonAnti = vec3(0.42, 0.12, 0.14);
        vec3 horizonSun = vec3(1.18, 0.42, 0.14);
        vec3 groundCol = vec3(0.14, 0.05, 0.04);

        float skyPos = clamp(y, 0.0, 1.0);
        vec3 dome = mix(horizonAnti, midRoseCol, smoothstep(0.0, 0.16, skyPos));
        dome = mix(dome, upperDuskCol, smoothstep(0.14, 0.42, skyPos));
        dome = mix(dome, zenithCol, smoothstep(0.38, 0.86, skyPos));

        // Sunset glow hugging the western/northern sun azimuth near horizon
        float lowBand = exp(-max(y, 0.0) * 5.2);
        dome += mix(vec3(0.0), horizonSun * 0.72, lowBand * pow(sunHoriz, 2.2));
        dome += vec3(0.58, 0.16, 0.10) * lowBand * sunHorizBroad * 0.35;

        // Warm desert floor bounce below y = 0
        dome = mix(groundCol, dome, smoothstep(-0.08, 0.025, y));

        // 2. Volumetric Sun Disc + Limb Darkening + Corona + Anamorphic Streak
        float sx = dot(dir, uSunRight);
        float sy = dot(dir, uSunUp);

        float discMask = 0.0;
        vec3 sunDiscCol = vec3(0.0);
        if (sunDot > 0.998) {
          float sunAngle = acos(sunDot);
          float sunRadius = 0.036;
          discMask = 1.0 - smoothstep(sunRadius * 0.94, sunRadius * 1.06, sunAngle);
          float rNorm = clamp(sunAngle / sunRadius, 0.0, 1.0);
          float mu = sqrt(max(0.0, 1.0 - rNorm * rNorm));
          float limb = pow(mu, 0.42);
          vec3 sunCoreCol = vec3(11.0, 8.8, 4.8);
          vec3 sunLimbCol = vec3(3.8, 1.35, 0.32);
          float lowerRim = smoothstep(0.02, -0.028, sy);
          sunDiscCol = mix(sunLimbCol, sunCoreCol, limb);
          sunDiscCol = mix(sunDiscCol, vec3(3.2, 0.82, 0.18), lowerRim * 0.35);
        }

        // Multi-layer corona & Mie scatter
        float innerCorona = pow(sunCos, 160.0);
        float midAureole = pow(sunCos, 24.0);
        float wideMie = pow(sunCos, 5.0);
        float crepuscular = 1.0;
        if (sunCos > 0.72) {
          float rayAng = atan(sy, sx);
          crepuscular = 0.86 + 0.14 * sin(rayAng * 9.0 + uTime * 0.15) * cos(rayAng * 5.0 - 0.8);
        }

        vec3 sunGlow =
          vec3(2.8, 1.55, 0.55) * innerCorona +
          vec3(1.15, 0.48, 0.16) * midAureole * crepuscular +
          vec3(0.42, 0.16, 0.07) * wideMie;

        // Subtle 1980s Panavision anamorphic horizontal sunset streak
        if (sunDot > 0.0) {
          float streakY = exp(-abs(sy) * 145.0);
          float streakX = exp(-abs(sx) * 7.5);
          sunGlow += vec3(0.85, 0.34, 0.11) * streakY * streakX;
        }

        // 3. 2-Layer Drifting Backlit Desert Clouds
        float cloudAlpha = 0.0;
        vec3 cloudColor = vec3(0.0);
        if (y > 0.008) {
          // High wispy desert cirrus streaks
          vec2 cirrusUv = (dir.xz / (y + 0.18)) * 0.55;
          vec2 cirrusDrift = cirrusUv + vec2(uTime * 0.0075, uTime * 0.003);
          float warp = fbm2(cirrusDrift * 1.4);
          float cirrusNoise = fbm3(vec2(cirrusDrift.x * 1.15 + warp * 0.65, cirrusDrift.y * 2.4 - warp * 0.35));
          float cirrusDens = smoothstep(0.50, 0.80, cirrusNoise) * 0.58;

          // Mid-altitude desert altocumulus bands
          vec2 altoUv = (dir.xz / (y + 0.13)) * 0.36;
          vec2 altoDrift = altoUv + vec2(uTime * 0.005, uTime * 0.002);
          float altoNoise = fbm4(altoDrift * vec2(1.0, 1.45));
          float altoDens = smoothstep(0.54, 0.78, altoNoise) * 0.72;

          // Sun-offset self-shadowing sample for backlit rims (pruned on clear sky)
          float sunExposure = 1.0;
          if (altoDens > 0.001) {
            vec2 sunStep = uSunXZ * 0.055;
            float altoSunNoise = fbm3((altoDrift + sunStep) * vec2(1.0, 1.45));
            sunExposure = clamp(1.0 - (altoSunNoise - altoNoise) * 2.6, 0.12, 1.0);
          }

          float horizonFade = smoothstep(0.008, 0.14, y);
          float totalDens = clamp(cirrusDens * 0.65 + altoDens, 0.0, 1.0) * horizonFade;

          float silverLining = pow(sunCos, 6.0) * (1.0 - totalDens * 0.55);
          vec3 cloudShadow = mix(vec3(0.10, 0.05, 0.13), vec3(0.24, 0.09, 0.16), horizonFade);
          vec3 cloudLit = mix(vec3(0.86, 0.36, 0.22), vec3(1.55, 0.78, 0.32), pow(sunCos, 2.5));
          cloudColor = mix(cloudShadow, cloudLit, sunExposure * (0.45 + 0.55 * horizonFade));
          cloudColor += vec3(2.4, 1.25, 0.48) * silverLining * 0.75;
          cloudAlpha = totalDens * 0.82;
        }

        // Compose sky + outer corona + clouds + blazing solar disc
        vec3 col = dome + sunGlow * (1.0 - cloudAlpha * 0.55);
        col = mix(col, cloudColor, cloudAlpha);

        // Solar disc punches crisply through light cirrus
        float sunTransmit = 1.0 - cloudAlpha * 0.68;
        col = mix(col, sunDiscCol, discMask * sunTransmit);

        // 4. High-Altitude Twilight Stars (only in clear upper dusk sky)
        if (y > 0.18) {
          vec3 starGrid = dir * 190.0;
          vec3 cell = floor(starGrid);
          vec3 local = fract(starGrid) - 0.5;
          float rnd = hash13(cell);
          if (rnd > 0.991) {
            vec3 jitter = vec3(
              hash13(cell + 11.3),
              hash13(cell + 27.9),
              hash13(cell + 43.1)
            ) - 0.5;
            float dist = length(local - jitter * 0.45);
            float starShape = smoothstep(0.16, 0.03, dist);
            float twinkle = 0.72 + 0.28 * sin(uTime * 2.4 + rnd * 120.0);
            float zenithMask = smoothstep(0.18, 0.62, y);
            float skyClearMask = (1.0 - cloudAlpha) * (1.0 - pow(sunCos, 1.5));
            vec3 starCol = mix(vec3(0.85, 0.92, 1.15), vec3(1.15, 0.96, 0.80), fract(rnd * 73.1));
            col += starCol * starShape * twinkle * zenithMask * skyClearMask * 0.95;
          }
        }

        // 5. Seamless Horizon Desert Dust Haze matching directional aerial perspective fog
        float fogBand = exp(-abs(y) * 13.5);
        vec3 horizonTwilight = uFogColor * vec3(0.68, 0.64, 1.08) + vec3(0.035, 0.020, 0.075);
        vec3 horizonSunward = uFogColor * vec3(1.28, 1.06, 0.72);
        vec3 horizonFogCol = mix(horizonTwilight, horizonSunward, smoothstep(-0.55, 0.75, sunDot));
        horizonFogCol += vec3(0.42, 0.21, 0.06) * pow(sunCos, 3.0) + vec3(0.45, 0.26, 0.08) * pow(sunCos, 10.0);
        col = mix(col, horizonFogCol, fogBand * 0.82);

        // Micro interleaved dither to prevent 8-bit gradient banding
        float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(max(col, 0.0) + dither, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthFunc: THREE.LessEqualDepth,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
}

const LAIR_SCALE = 1.35;
const LAIR_RIM_Y = 36 * LAIR_SCALE; // 48.6m chimney rim height
const LAIR_OUTER_RADIUS = 74;

const MV_SAND = new THREE.Color(0xc8925a);
const MV_SCRUB = new THREE.Color(0x887d4b);
const MV_TALUS = new THREE.Color(0xb05a39);
const MV_CLIFF_RED = new THREE.Color(0xc4512c);
const MV_CLIFF_BUFF = new THREE.Color(0xdc824e);
const MV_CLIFF_DARK = new THREE.Color(0x6e2722);
const MV_CAPROCK = new THREE.Color(0xd58f57);
const MV_RIM_SHADOW = new THREE.Color(0x4a241d);

function sampleMonumentRockColor(wx, wy, wz, outColor, { darkenInnerRim = false } = {}) {
  const angle = Math.atan2(wz, wx);
  const varnish = Math.sin(angle * 11.0 + 1.4) * 0.5 + 0.5;
  const strataA = Math.sin(wy * 0.34 + 1.2 + Math.sin(angle * 3.0) * 0.45) * 0.5 + 0.5;
  const strataB = Math.sin(wy * 0.85 - 0.6) * 0.5 + 0.5;
  const strata = strataA * 0.65 + strataB * 0.35;

  if (wy < 6.5) {
    const scrubPatch = smoothstep(0.38, 0.72, fbm(wx * 0.0095 + 7.4, wz * 0.0095 - 5.1, 2));
    outColor.copy(MV_SAND).lerp(MV_SCRUB, scrubPatch * 0.58);
    outColor.lerp(MV_TALUS, smoothstep(0.8, 6.5, wy));
  } else if (wy < 22) {
    const t = smoothstep(6.5, 22, wy);
    outColor.copy(MV_TALUS).lerp(MV_CLIFF_RED, t * 0.78);
    outColor.lerp(MV_CLIFF_DARK, (1 - strata) * 0.26);
  } else if (wy < 43) {
    outColor.copy(MV_CLIFF_RED);
    if (strata > 0.6) {
      outColor.lerp(MV_CLIFF_BUFF, (strata - 0.6) * 1.4);
    } else if (strata < 0.35) {
      outColor.lerp(MV_CLIFF_DARK, (0.35 - strata) * 1.6);
    }
    if (varnish > 0.68) {
      outColor.lerp(MV_CLIFF_DARK, (varnish - 0.68) * 0.48);
    }
    outColor.lerp(MV_CAPROCK, smoothstep(35, 43, wy) * 0.55);
  } else {
    outColor.copy(MV_CLIFF_BUFF).lerp(MV_CAPROCK, smoothstep(43, 49, wy));
  }

  if (darkenInnerRim) {
    const r = Math.hypot(wx, wz);
    const innerRim = 1 - smoothstep(12.5, 21.0, r);
    outColor.lerp(MV_RIM_SHADOW, innerRim * 0.62);
  }

  const micro = (hash2D(Math.round(wx * 1.5), Math.round(wz * 1.5)) - 0.5) * 0.05;
  outColor.r = Math.min(1, Math.max(0, outColor.r + micro));
  outColor.g = Math.min(1, Math.max(0, outColor.g + micro * 0.72));
  outColor.b = Math.min(1, Math.max(0, outColor.b + micro * 0.5));
}

function applyMonumentValleyExteriorStyle(mesh, exteriorMat) {
  if (!mesh.geometry || !mesh.geometry.attributes || !mesh.geometry.attributes.position) return;
  const geo = mesh.geometry;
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
  mesh.material = exteriorMat;
}

function addLairTalusApronAndOutcrops(lairGroup, exteriorMat) {
  const segs = 56;
  const rings = 10;
  const totalVerts = segs * rings;
  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];
  const c = new THREE.Color();

  // Concave Monument Valley talus scree skirt flaring from the cliff flanks into the desert floor
  for (let r = 0; r < rings; r++) {
    const u = r / (rings - 1); // 0 = high against cliff flank, 1 = outer sand edge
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

      // Sweeping concave scree curve that hugs the cliff at u=0 and blends under sand at u=1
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
      // Baked crevice & ground-contact AO along cliff flanks, gully seams, and desert sand base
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

  // Scattered weathered Monument Valley sandstone outcrops & boulders around the talus perimeter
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
      // Flatten top slightly & crag sides like eroded Navajo sandstone blocks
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

    const boulder = new THREE.Mesh(bGeo, exteriorMat);
    boulder.position.set(wx, gy + spec.sy * 0.22, wz);
    boulder.rotation.y = spec.angle * 1.7 + i;
    boulder.matrixAutoUpdate = false;
    boulder.updateMatrix();
    lairGroup.add(boulder);
  }
  outcropBaseGeo.dispose();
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
        // Soft Fresnel fade so volumetric cone edges dissolve into the dark cavern
        float edge = pow(abs(dot(normalize(vWorldNormal), viewDir)), 1.65);

        // Height gradient: brighter misty skylight higher up, soft dispersal near floor
        float h = clamp(vLocalY / 44.0, 0.0, 1.0);
        float bottomFade = smoothstep(0.0, 0.14, h);
        float topFade = 1.0 - smoothstep(0.76, 1.0, h);
        float heightProfile = mix(0.42, 1.0, smoothstep(0.05, 0.65, h)) * bottomFade * topFade;

        // Subtle drifting cavern mist wisps inside the light shaft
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

function createAirwolfLair(scene, surfaceTextures = null, aerialFogUniforms = null) {
  const lairGroup = new THREE.Group();
  scene.add(lairGroup);

  // Subtle weathered landing pad markings on the cavern floor (lit by overhead spotlight only)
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

  // Iconic Airwolf Lair lighting: tight overhead skylight cone + crisp shadow + cool blue cavern mist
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

  // Cool steel-blue atmospheric mist & rim fill kissing upper rock edges and damp floor patches
  const mistTarget = new THREE.Object3D();
  mistTarget.position.set(0, 1.0, 2.0);
  lairGroup.add(mistTarget);

  const mistLight = new THREE.SpotLight(0x3a78bd, 28, 54, 0.88, 0.92, 1.1);
  mistLight.position.set(-10, 22, -6);
  mistLight.target = mistTarget;
  lairGroup.add(mistLight);

  const beamMat = createLairVolumetricBeamMaterial();

  const lairInfo = {
    group: lairGroup,
    centerX: 0,
    centerZ: 0,
    floorY: 0,
    rimY: LAIR_RIM_Y,
    outerRadius: LAIR_OUTER_RADIUS,
    loaded: false,
    spotLight,
    mistLight,
    beamMat,
    getInnerRadius(y) {
      if (y <= 10) return 24.0;
      const t = Math.max(0, Math.min(1, (y - 10) / 14));
      return 24.0 + (12.4 - 24.0) * t;
    },
    isInside(pos) {
      return Math.hypot(pos.x, pos.z) < 42 && pos.y < 50.0;
    },
  };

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
  applyMonumentAtmosphericShader(
    exteriorSandstoneMat,
    aerialFogUniforms || SUN_DIRECTION,
    { dualFreqDetail: true }
  );
  addLairTalusApronAndOutcrops(lairGroup, exteriorSandstoneMat);

  const gltfLoader = new GLTFLoader();
  gltfLoader.load(
    './models/airwolf_lair.glb',
    (gltf) => {
      const model = gltf.scene;
      model.scale.setScalar(LAIR_SCALE);
      // Align Blender cavern floor (Z = -0.32) flush with world y = 0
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

        // Cavern rocks & interior shell receive the dramatic overhead spotlight shadow
        if (
          child.name === 'Lair_Cavern_Interior_Shell' ||
          child.name === 'Lair_Cavern_Talus_Scree' ||
          child.name.startsWith('Lair_V2_Photoscanned_WallRock_') ||
          child.name.startsWith('Lair_V8_Arch_BaseBoulder_')
        ) {
          child.receiveShadow = true;
        }

        // Dial down halogen tripod filament glare so the cavern stays pitch-dark & moody
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.name === 'MAT_Lair_V3_Halogen_Filament') {
            m.emissiveIntensity = 0.06;
            m.needsUpdate = true;
          }
          if (
            child.name === 'Lair_Cavern_Interior_Shell' ||
            child.name === 'Lair_Exterior_Mesa_Cliff' ||
            child.name === 'Lair_Mesa_Chimney_Rim'
          ) {
            m.side = THREE.DoubleSide;
            m.needsUpdate = true;
          }
        }
      });

      lairGroup.add(model);
      lairGroup.updateMatrixWorld(true);
      model.traverse((c) => {
        c.matrixAutoUpdate = false;
      });
      lairGroup.matrixAutoUpdate = false;
      lairGroup.updateMatrix();
      lairInfo.loaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load /models/airwolf_lair.glb:', err);
      lairInfo.loaded = true;
    }
  );

  return lairInfo;
}

/**
 * Builds the infinite chunk-streamed desert canyon world, horizon-locked
 * sunset sky dome, sun disc, fog, and Lair helipad.
 */
export function createDesertWorld(scene) {
  const fogHex = 0x9a463d;
  scene.fog = new THREE.FogExp2(fogHex, 0.00132);

  // Horizon-locked procedural sunset sky dome & volumetric sun
  const skyGroup = new THREE.Group();
  scene.add(skyGroup);

  const skyGeo = new THREE.SphereGeometry(1600, 48, 32);
  const skyMat = createSunsetSkyMaterial(fogHex);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = 100;
  skyGroup.add(skyDome);

  const surfaceTextures = createDesertSurfaceTextures();
  const aerialFogUniforms = createAerialFogUniforms(SUN_DIRECTION);

  // Shared smooth-shaded terrain material with:
  // - Tangent-space Sobel RGB normal maps
  // - Slope-blended world-space triplanar cliffs (zero vertical UV stretching on canyon walls)
  // - Dual-frequency (1x micro + 0.17x macro) anti-tiling detail blending
  // - Directional sunset aerial perspective & height-based valley fog
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: surfaceTextures.sand.map,
    normalMap: surfaceTextures.sand.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 0.92,
    metalness: 0.03,
    flatShading: false,
  });
  terrainMat.customProgramCacheKey = () => 'mv-terrain-triplanar-v2';
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: surfaceTextures.cliff.map };
    shader.uniforms.uCliffNormalMap = { value: surfaceTextures.cliff.normalMap };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vMvWorldPos;
varying vec3 vMvWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 mvWp = modelMatrix * vec4( transformed, 1.0 );
vMvWorldPos = mvWp.xyz;
vMvWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uCliffMap;
uniform sampler2D uCliffNormalMap;
varying vec3 vMvWorldPos;
varying vec3 vMvWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec3 mvWN = normalize( vMvWorldNormal );
  float mvCliffBlend = 1.0 - smoothstep( 0.64, 0.80, abs( mvWN.y ) );

  // Dual-frequency world-space desert sand (1x micro + 0.17x macro anti-tiling)
  vec2 mvSandMicroUv = vMvWorldPos.xz * 0.028;
  vec2 mvSandMacroUv = mvSandMicroUv * 0.17 + vec2( 0.37, 0.21 );
  vec4 mvSandCol = mix( texture2D( map, mvSandMicroUv ), texture2D( map, mvSandMacroUv ), 0.42 );

  // World-space triplanar side-projected sandstone strata for steep canyon cliffs
  vec2 mvWallXMicro = vec2( vMvWorldPos.z, vMvWorldPos.y ) * 0.030;
  vec2 mvWallZMicro = vec2( vMvWorldPos.x, vMvWorldPos.y ) * 0.030;
  float mvWX = pow( abs( mvWN.x ), 3.0 );
  float mvWZ = pow( abs( mvWN.z ), 3.0 );
  float mvWSum = max( mvWX + mvWZ, 0.0001 );
  mvWX /= mvWSum;
  mvWZ /= mvWSum;

  vec4 mvCliffX = mix(
    texture2D( uCliffMap, mvWallXMicro ),
    texture2D( uCliffMap, mvWallXMicro * 0.17 + vec2( 0.29, 0.13 ) ),
    0.40
  );
  vec4 mvCliffZ = mix(
    texture2D( uCliffMap, mvWallZMicro ),
    texture2D( uCliffMap, mvWallZMicro * 0.17 + vec2( 0.53, 0.19 ) ),
    0.40
  );
  vec4 mvCliffCol = mvCliffX * mvWX + mvCliffZ * mvWZ;

  diffuseColor *= mix( mvSandCol, mvCliffCol, mvCliffBlend );
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#if defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 mvNWorld = normalize( vMvWorldNormal );
  float mvNCliffBlend = 1.0 - smoothstep( 0.64, 0.80, abs( mvNWorld.y ) );

  // Dual-frequency sand normal perturbation in world space (seam-free across chunks)
  vec2 mvSNMicroUv = vMvWorldPos.xz * 0.028;
  vec3 mvSNMicro = texture2D( normalMap, mvSNMicroUv ).xyz * 2.0 - 1.0;
  vec3 mvSNMacro = texture2D( normalMap, mvSNMicroUv * 0.17 + vec2( 0.37, 0.21 ) ).xyz * 2.0 - 1.0;
  vec2 mvSNXY = ( mvSNMicro.xy * 0.68 + mvSNMacro.xy * 0.32 ) * normalScale;
  vec3 mvSandWorldN = normalize( mvNWorld + vec3( mvSNXY.x, 0.0, mvSNXY.y ) * 0.55 );

  // World-space triplanar cliff normal perturbation (zero vertical UV stretch)
  vec2 mvCNXUv = vec2( vMvWorldPos.z, vMvWorldPos.y ) * 0.030;
  vec2 mvCNZUv = vec2( vMvWorldPos.x, vMvWorldPos.y ) * 0.030;
  float mvNWX = pow( abs( mvNWorld.x ), 3.0 );
  float mvNWZ = pow( abs( mvNWorld.z ), 3.0 );
  float mvNWSum = max( mvNWX + mvNWZ, 0.0001 );
  mvNWX /= mvNWSum;
  mvNWZ /= mvNWSum;

  vec3 mvCNX = mix(
    texture2D( uCliffNormalMap, mvCNXUv ).xyz * 2.0 - 1.0,
    texture2D( uCliffNormalMap, mvCNXUv * 0.17 + vec2( 0.29, 0.13 ) ).xyz * 2.0 - 1.0,
    0.34
  );
  vec3 mvCNZ = mix(
    texture2D( uCliffNormalMap, mvCNZUv ).xyz * 2.0 - 1.0,
    texture2D( uCliffNormalMap, mvCNZUv * 0.17 + vec2( 0.53, 0.19 ) ).xyz * 2.0 - 1.0,
    0.34
  );
  vec3 mvCliffWorldNX = normalize( mvNWorld + vec3( 0.0, mvCNX.y, -mvCNX.x * sign( mvNWorld.x + 0.0001 ) ) * normalScale.x * 0.65 );
  vec3 mvCliffWorldNZ = normalize( mvNWorld + vec3( mvCNZ.x * sign( mvNWorld.z + 0.0001 ), mvCNZ.y, 0.0 ) * normalScale.x * 0.65 );
  vec3 mvCliffWorldN = normalize( mvCliffWorldNX * mvNWX + mvCliffWorldNZ * mvNWZ );

  vec3 mvBlendedWorldN = normalize( mix( mvSandWorldN, mvCliffWorldN, mvNCliffBlend ) );
  normal = normalize( ( viewMatrix * vec4( mvBlendedWorldN, 0.0 ) ).xyz );
#endif`
      );

    patchAerialFogShader(shader, aerialFogUniforms, { worldPosVar: 'vMvWorldPos' });
  };

  const cValleySand = new THREE.Color(0xc8925a);
  const cValleyScrub = new THREE.Color(0x887d4b);
  const cTalus = new THREE.Color(0xb05a39);
  const cCliffRed = new THREE.Color(0xc4512c);
  const cCliffBuff = new THREE.Color(0xdc824e);
  const cCliffDark = new THREE.Color(0x6e2722);
  const cMesaTop = new THREE.Color(0xd58f57);
  const scratch = new THREE.Color();

  const terrainRoot = new THREE.Group();
  scene.add(terrainRoot);

  const activeChunks = new Map();
  const chunkPool = [];
  const pendingQueue = [];
  const pendingKeys = new Set();
  let lastChunkX = null;
  let lastChunkZ = null;

  function acquireChunkMesh() {
    if (chunkPool.length > 0) {
      const reused = chunkPool.pop();
      reused.visible = true;
      return reused;
    }

    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SEGMENTS, CHUNK_SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const vertCount = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.matrixAutoUpdate = false;
    terrainRoot.add(mesh);
    return mesh;
  }

  function populateChunk(mesh, cx, cz) {
    const offsetX = cx * CHUNK_SIZE;
    const offsetZ = cz * CHUNK_SIZE;
    mesh.position.set(offsetX, 0, offsetZ);
    mesh.updateMatrix();

    const pos = mesh.geometry.attributes.position;
    const col = mesh.geometry.attributes.color;
    const colors = col.array;

    for (let i = 0; i < pos.count; i++) {
      const wx = offsetX + pos.getX(i);
      const wz = offsetZ + pos.getZ(i);
      const y = sampleDesertHeight(wx, wz);
      const distFromLair = Math.hypot(wx, wz);
      const lairSink = (1 - smoothstep(52, 68, distFromLair)) * 2.2;
      pos.setY(i, y - lairSink);

      if (y < 6) {
        // Expansive Monument Valley floor: dusty golden-ochre sand mottled with sage scrub patches
        const scrubPatch = smoothstep(0.38, 0.72, fbm(wx * 0.0095 + 7.4, wz * 0.0095 - 5.1, 2));
        scratch.copy(cValleySand).lerp(cValleyScrub, scrubPatch * 0.62);
        scratch.lerp(cTalus, smoothstep(1.2, 6, y));
      } else if (y < 26) {
        // Concave terracotta talus scree apron
        const t = smoothstep(6, 26, y);
        scratch.copy(cTalus).lerp(cCliffRed, t * 0.75);
        const strata = Math.sin(y * 0.42) * 0.5 + 0.5;
        scratch.lerp(cCliffDark, (1 - strata) * 0.28);
      } else if (y < 76) {
        // Sheer Navajo sandstone cliff face with horizontal sedimentary strata bands
        const strataA = Math.sin(y * 0.34 + 1.2) * 0.5 + 0.5;
        const strataB = Math.sin(y * 0.85 - 0.6) * 0.5 + 0.5;
        const strata = strataA * 0.65 + strataB * 0.35;
        scratch.copy(cCliffRed);
        if (strata > 0.6) {
          scratch.lerp(cCliffBuff, (strata - 0.6) * 1.4);
        } else if (strata < 0.35) {
          scratch.lerp(cCliffDark, (0.35 - strata) * 1.65);
        }
        scratch.lerp(cMesaTop, smoothstep(62, 76, y) * 0.6);
      } else {
        scratch.copy(cMesaTop);
      }

      const tint = (hash2D(Math.round(wx), Math.round(wz)) - 0.5) * 0.06;
      colors[i * 3] = Math.min(1, Math.max(0, scratch.r + tint));
      colors[i * 3 + 1] = Math.min(1, Math.max(0, scratch.g + tint * 0.7));
      colors[i * 3 + 2] = Math.min(1, Math.max(0, scratch.b + tint * 0.5));
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  function updateChunks(playerX, playerZ, immediate = false) {
    const pcx = Math.floor(playerX / CHUNK_SIZE + 0.5);
    const pcz = Math.floor(playerZ / CHUNK_SIZE + 0.5);

    if (pcx !== lastChunkX || pcz !== lastChunkZ) {
      lastChunkX = pcx;
      lastChunkZ = pcz;

      // Recycle out-of-range chunks into pool
      for (const [key, entry] of activeChunks.entries()) {
        if (
          Math.abs(entry.cx - pcx) > VIEW_RADIUS ||
          Math.abs(entry.cz - pcz) > VIEW_RADIUS
        ) {
          entry.mesh.visible = false;
          chunkPool.push(entry.mesh);
          activeChunks.delete(key);
        }
      }

      // Prune out-of-range queued chunks
      for (let i = pendingQueue.length - 1; i >= 0; i--) {
        const item = pendingQueue[i];
        if (Math.abs(item.cx - pcx) > VIEW_RADIUS || Math.abs(item.cz - pcz) > VIEW_RADIUS) {
          pendingKeys.delete(item.key);
          pendingQueue.splice(i, 1);
        }
      }

      // Queue or immediately build missing chunks around player
      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
          const cx = pcx + dx;
          const cz = pcz + dz;
          const key = `${cx},${cz}`;
          if (!activeChunks.has(key) && !pendingKeys.has(key)) {
            if (immediate) {
              const mesh = acquireChunkMesh();
              populateChunk(mesh, cx, cz);
              activeChunks.set(key, { cx, cz, mesh });
            } else {
              pendingKeys.add(key);
              pendingQueue.push({ cx, cz, key, distSq: dx * dx + dz * dz });
            }
          }
        }
      }

      if (!immediate && pendingQueue.length > 1) {
        pendingQueue.sort((a, b) => a.distSq - b.distSq);
      }
    }

    if (!immediate && pendingQueue.length > 0) {
      const budget = Math.min(MAX_CHUNKS_PER_FRAME, pendingQueue.length);
      for (let i = 0; i < budget; i++) {
        const next = pendingQueue.shift();
        pendingKeys.delete(next.key);
        const mesh = acquireChunkMesh();
        populateChunk(mesh, next.cx, next.cz);
        activeChunks.set(next.key, { cx: next.cx, cz: next.cz, mesh });
      }
    }
  }

  // Initial chunk grid around origin, Airwolf Lair, Monument Valley formations, dirt tracks, and tumbleweeds
  updateChunks(0, 0, true);
  const lair = createAirwolfLair(scene, surfaceTextures, aerialFogUniforms);
  const monuments = createMonumentValleyScenery(
    scene,
    sampleDesertHeight,
    sampleCanyonCenterX,
    sampleEastCanyonZ,
    sampleWestCanyonZ,
    surfaceTextures,
    aerialFogUniforms
  );
  createDesertVehicleTracks(
    scene,
    sampleDesertHeight,
    sampleCanyonCenterX,
    sampleEastCanyonZ,
    sampleWestCanyonZ,
    aerialFogUniforms
  );
  const tumbleweeds = createDesertTumbleweeds(scene, sampleDesertHeight);

  return {
    lair,
    aerialFogUniforms,
    setAerialFogMix(mix) {
      aerialFogUniforms.uAerialMix.value = Math.max(0, Math.min(1, mix));
    },
    getGroundHeight(x, z) {
      const baseH = sampleDesertHeight(x, z);
      const monH = monuments.sampleHeight(x, z);
      return monH > baseH ? monH : baseH;
    },
    update(playerPos, dt = 0) {
      skyMat.uniforms.uTime.value += dt;
      skyGroup.position.set(playerPos.x, playerPos.y, playerPos.z);
      updateChunks(playerPos.x, playerPos.z, false);
      tumbleweeds.update(playerPos, dt);
    },
  };
}
