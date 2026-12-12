import * as THREE from 'three';
import { smoothstep } from './worldUtils.js';
import {
  GLSL_DAY_HORIZON_MIE,
  GLSL_HASH12,
  GLSL_HASH13,
  GLSL_VNOISE,
} from './shaderChunks.js';

export const SUN_DIRECTION = new THREE.Vector3(240, 175, -1250).normalize();
export const MOON_DIRECTION = new THREE.Vector3(-210, 295, -1120).normalize();

function createSunsetSkyMaterial(fogHex, alpine = false, night = false) {
  const celestialDir = night ? MOON_DIRECTION : SUN_DIRECTION;
  const sunRight = new THREE.Vector3(0, 1, 0).cross(celestialDir).normalize();
  const sunUp = new THREE.Vector3().crossVectors(celestialDir, sunRight);
  const sunXZ = new THREE.Vector2(celestialDir.x, celestialDir.z).normalize();

  const defines = {};
  if (night) defines.IS_NIGHT = 1;
  if (alpine && !night) defines.IS_ALPINE = 1;

  return new THREE.ShaderMaterial({
    defines,
    uniforms: {
      uSunDir: { value: celestialDir.clone() },
      uSunRight: { value: sunRight },
      uSunUp: { value: sunUp },
      uSunXZ: { value: sunXZ },
      uTime: { value: 0 },
      uFogColor: { value: new THREE.Color(fogHex) },
      uStratosphere: { value: 0 },
      uSlas: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Strip camera translation so the 12-triangle skybox is always centered on
        // the camera at zero parallax up to 89,000 ft.
        vec4 clipPos = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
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
      uniform float uStratosphere;
      uniform float uSlas;
      varying vec3 vDir;

      ${GLSL_HASH12}
      ${GLSL_HASH13}
      ${GLSL_VNOISE}
      ${GLSL_DAY_HORIZON_MIE}

      float fbm2(vec2 p) {
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        float v = 0.52 * vnoise(p);
        p = rot * p * 2.07 + vec2(17.3, 9.2);
        return v + 0.26 * vnoise(p);
      }

      float fbm3(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          val += amp * vnoise(p);
          p = rot * p * 2.07 + vec2(17.3, 9.2);
          amp *= 0.5;
        }
        return val;
      }

      #ifndef IS_NIGHT
      float fbm4(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          val += amp * vnoise(p);
          p = rot * p * 2.07 + vec2(17.3, 9.2);
          amp *= 0.5;
        }
        return val;
      }
      #endif

      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;
        float sunDot = clamp(dot(dir, uSunDir), -1.0, 1.0);
        float sunCos = max(sunDot, 0.0);

        float strat = clamp(uStratosphere, 0.0, 1.0);
        vec3 dome;
        float discMask = 0.0;
        vec3 sunDiscCol = vec3(0.0);
        vec3 sunGlow = vec3(0.0);
        float cloudAlpha = 0.0;
        vec3 cloudColor = vec3(0.0);
        float sx = dot(dir, uSunRight);
        float sy = dot(dir, uSunUp);

        #ifdef IS_NIGHT
          // Near-black obsidian night sky so stars and cratered moon stand out cleanly
          vec3 nZenith = vec3(0.00015, 0.00022, 0.00065);
          vec3 nMid = mix(vec3(0.0005, 0.00085, 0.0020), nZenith, strat);
          vec3 nHorizon = mix(vec3(0.0016, 0.0024, 0.0048), vec3(0.0006, 0.0010, 0.0024), strat);
          vec3 nGround = vec3(0.0004, 0.0006, 0.0012);

          float nPos = clamp(y, 0.0, 1.0);
          dome = mix(nHorizon, nMid, smoothstep(0.0, 0.24, nPos));
          dome = mix(dome, nZenith, smoothstep(0.20, 0.72, nPos));
          dome = mix(nGround, dome, smoothstep(-0.08, 0.025, y));

          // Crisp silver-ivory Moon with dark lunar maria, crater texture & gentle phase terminator
          if (sunDot > 0.9965) {
            float moonAng = acos(sunDot);
            float moonRad = 0.036;
            discMask = 1.0 - smoothstep(moonRad * 0.94, moonRad * 1.03, moonAng);
            vec2 mUv = vec2(sx, sy) / moonRad; // -1..1 across lunar disc
            float r2 = dot(mUv, mUv);
            float sphereZ = sqrt(max(0.0, 1.0 - r2));
            vec3 moonN = vec3(mUv.x, mUv.y, sphereZ);

            // Subtle waxing-gibbous terminator so it reads unmistakably as a 3D rocky Moon
            vec3 moonLightDir = normalize(vec3(0.32, 0.14, 0.94));
            float phaseLit = smoothstep(-0.06, 0.28, dot(moonN, moonLightDir));
            float limbShade = 0.62 + 0.38 * pow(sphereZ, 0.45);

            // Distinct dark basaltic maria seas + fine highland craters (never clipped to flat white)
            float mariaBroad = fbm3(mUv * 2.6 + vec2(1.4, -2.1));
            float mariaFine = fbm2(mUv * 6.8 + vec2(-3.7, 5.2));
            float craterNoise = vnoise(mUv * 18.0 + vec2(8.1, 4.3));
            float mareMask = smoothstep(0.42, 0.66, mariaBroad * 0.72 + mariaFine * 0.28);
            vec3 mareCol = vec3(0.20, 0.22, 0.26);
            vec3 highlandCol = vec3(0.76, 0.78, 0.82) * (0.90 + 0.16 * craterNoise);
            vec3 moonSurface = mix(mareCol, highlandCol, mareMask);
            vec3 earthshine = vec3(0.012, 0.015, 0.022);
            sunDiscCol = mix(earthshine, moonSurface * limbShade, phaseLit);
          }

          // Tight, restrained moonlight halo (never washes out the near-black sky like a sun)
          float moonCorona = pow(sunCos, 180.0);
          float moonHalo = pow(sunCos, 28.0);
          sunGlow =
            vec3(0.055, 0.068, 0.095) * moonCorona +
            vec3(0.010, 0.014, 0.024) * moonHalo;

          // Very faint high-altitude night wisps silhouetted against the dark sky
          if (y > 0.015 && strat < 0.56) {
            vec2 cUv = (dir.xz / (y + 0.16)) * 0.42 + vec2(uTime * 0.004, uTime * 0.0018);
            float cNoise = fbm3(cUv * vec2(1.0, 1.45));
            float cDens = smoothstep(0.58, 0.82, cNoise) * 0.42 * smoothstep(0.015, 0.16, y);
            float silverRim = pow(sunCos, 10.0);
            cloudColor = mix(vec3(0.0012, 0.0018, 0.0036), vec3(0.022, 0.028, 0.044), silverRim);
            cloudAlpha = cDens * 0.55 * (1.0 - smoothstep(0.14, 0.55, strat));
          }
        #else
          vec2 dirXZ = length(dir.xz) > 0.0001 ? normalize(dir.xz) : vec2(0.0, -1.0);
          float sunHoriz = max(dot(dirXZ, uSunXZ), 0.0);
          float sunHorizBroad = pow(0.5 + 0.5 * dot(dirXZ, uSunXZ), 1.8);

          #ifdef IS_ALPINE
            float alp = 1.0 - strat;
            vec3 zenithCol = mix(vec3(0.0008, 0.0014, 0.006), vec3(0.014, 0.045, 0.14), alp);
            vec3 upperDuskCol = mix(vec3(0.003, 0.006, 0.028), vec3(0.045, 0.125, 0.28), alp);
            vec3 midRoseCol = mix(vec3(0.016, 0.028, 0.088), vec3(0.08, 0.19, 0.36), alp);
            vec3 horizonAnti = mix(vec3(0.055, 0.095, 0.22), vec3(0.22, 0.29, 0.38), alp);
            vec3 horizonSun = mix(vec3(0.72, 0.34, 0.16), vec3(0.92, 0.54, 0.24), alp);
            vec3 groundCol = mix(vec3(0.032, 0.038, 0.068), vec3(0.06, 0.11, 0.09), alp);
          #else
            vec3 zenithCol = mix(vec3(0.008, 0.010, 0.048), vec3(0.0008, 0.0014, 0.006), strat);
            vec3 upperDuskCol = mix(vec3(0.042, 0.020, 0.110), vec3(0.003, 0.006, 0.028), strat);
            vec3 midRoseCol = mix(vec3(0.24, 0.055, 0.16), vec3(0.016, 0.028, 0.088), strat);
            vec3 horizonAnti = mix(vec3(0.42, 0.12, 0.14), vec3(0.055, 0.095, 0.22), strat);
            vec3 horizonSun = mix(vec3(1.18, 0.42, 0.14), vec3(0.72, 0.34, 0.16), strat);
            vec3 groundCol = mix(vec3(0.14, 0.05, 0.04), vec3(0.032, 0.038, 0.068), strat);
          #endif

          float skyPos = clamp(y, 0.0, 1.0);
          dome = mix(horizonAnti, midRoseCol, smoothstep(0.0, mix(0.16, 0.08, strat), skyPos));
          dome = mix(dome, upperDuskCol, smoothstep(mix(0.14, 0.05, strat), mix(0.42, 0.22, strat), skyPos));
          dome = mix(dome, zenithCol, smoothstep(mix(0.38, 0.18, strat), mix(0.86, 0.48, strat), skyPos));

          float lowBand = exp(-max(y, 0.0) * mix(5.2, 16.0, strat));
          dome += mix(vec3(0.0), horizonSun * 0.72, lowBand * pow(sunHoriz, 2.2));
          dome += vec3(0.58, 0.16, 0.10) * lowBand * sunHorizBroad * mix(0.35, 0.14, strat);

          dome = mix(groundCol, dome, smoothstep(-0.08, 0.025, y));

          // 2. Volumetric Sun Disc + Limb Darkening + Corona + Anamorphic Streak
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

          float innerCorona = pow(sunCos, 160.0);
          float midAureole = pow(sunCos, 24.0);
          float wideMie = pow(sunCos, 5.0);
          float crepuscular = 1.0;
          if (sunCos > 0.72) {
            float rayAng = atan(sy, sx);
            crepuscular = 0.86 + 0.14 * sin(rayAng * 9.0 + uTime * 0.15) * cos(rayAng * 5.0 - 0.8);
          }

          sunGlow =
            vec3(2.8, 1.55, 0.55) * innerCorona +
            vec3(1.15, 0.48, 0.16) * midAureole * crepuscular +
            vec3(0.42, 0.16, 0.07) * wideMie;

          if (sunDot > 0.0) {
            float streakY = exp(-abs(sy) * 145.0);
            float streakX = exp(-abs(sx) * 7.5);
            sunGlow += vec3(0.85, 0.34, 0.11) * streakY * streakX;
          }

          // 3. 2-Layer Drifting Backlit Desert/Alpine Clouds (skipped above stratosphere)
          if (y > 0.008 && strat < 0.56) {
            vec2 cirrusUv = (dir.xz / (y + 0.18)) * 0.55;
            vec2 cirrusDrift = cirrusUv + vec2(uTime * 0.0075, uTime * 0.003);
            float warp = fbm2(cirrusDrift * 1.4);
            float cirrusNoise = fbm3(vec2(cirrusDrift.x * 1.15 + warp * 0.65, cirrusDrift.y * 2.4 - warp * 0.35));
            float cirrusDens = smoothstep(0.50, 0.80, cirrusNoise) * 0.58;

            vec2 altoUv = (dir.xz / (y + 0.13)) * 0.36;
            vec2 altoDrift = altoUv + vec2(uTime * 0.005, uTime * 0.002);
            float altoNoise = fbm4(altoDrift * vec2(1.0, 1.45));
            float altoDens = smoothstep(0.54, 0.78, altoNoise) * 0.72;

            float sunExposure = 1.0;
            if (altoDens > 0.001) {
              vec2 sunStep = uSunXZ * 0.055;
              float altoSunNoise = fbm3((altoDrift + sunStep) * vec2(1.0, 1.45));
              sunExposure = clamp(1.0 - (altoSunNoise - altoNoise) * 2.6, 0.12, 1.0);
            }

            float horizonFade = smoothstep(0.008, 0.14, y);
            float totalDens = clamp(cirrusDens * 0.65 + altoDens, 0.0, 1.0) * horizonFade;

            float silverLining = pow(sunCos, 6.0) * (1.0 - totalDens * 0.55);
            #ifdef IS_ALPINE
              vec3 cloudShadow = mix(
                mix(vec3(0.10, 0.05, 0.13), vec3(0.24, 0.09, 0.16), horizonFade),
                mix(vec3(0.16, 0.22, 0.34), vec3(0.32, 0.36, 0.46), horizonFade),
                alp
              );
              vec3 cloudLit = mix(
                mix(vec3(0.86, 0.36, 0.22), vec3(1.55, 0.78, 0.32), pow(sunCos, 2.5)),
                mix(vec3(0.95, 0.84, 0.68), vec3(1.48, 1.18, 0.72), pow(sunCos, 2.5)),
                alp
              );
            #else
              vec3 cloudShadow = mix(vec3(0.10, 0.05, 0.13), vec3(0.24, 0.09, 0.16), horizonFade);
              vec3 cloudLit = mix(vec3(0.86, 0.36, 0.22), vec3(1.55, 0.78, 0.32), pow(sunCos, 2.5));
            #endif
            cloudColor = mix(cloudShadow, cloudLit, sunExposure * (0.45 + 0.55 * horizonFade));
            cloudColor += vec3(2.4, 1.25, 0.48) * silverLining * 0.75;
            cloudAlpha = totalDens * 0.82 * (1.0 - smoothstep(0.10, 0.55, strat));
          }
        #endif

        vec3 col = dome + sunGlow * (1.0 - cloudAlpha * 0.55);
        col = mix(col, cloudColor, cloudAlpha);

        float sunTransmit = 1.0 - cloudAlpha * 0.68;
        col = mix(col, sunDiscCol, discMask * sunTransmit);

        // 4. High-Altitude Twilight, Night & Stratospheric Stars
        #ifdef IS_NIGHT
          float starMinY = 0.012;
        #else
          float starMinY = mix(0.18, 0.015, strat);
        #endif
        if (y > starMinY) {
          vec3 starGrid = dir * 190.0;
          vec3 cell = floor(starGrid);
          vec3 local = fract(starGrid) - 0.5;
          float rnd = hash13(cell);
          #ifdef IS_NIGHT
            float starThreshold = 0.968;
          #else
            float starThreshold = mix(0.991, 0.982, strat);
          #endif
          if (rnd > starThreshold) {
            vec3 jitter = vec3(
              hash13(cell + 11.3),
              hash13(cell + 27.9),
              hash13(cell + 43.1)
            ) - 0.5;
            float dist = length(local - jitter * 0.45);
            float starShape = smoothstep(0.16, 0.03, dist);
            float twinkle = 0.72 + 0.28 * sin(uTime * 2.4 + rnd * 120.0);
            #ifdef IS_NIGHT
              float zenithMask = smoothstep(starMinY, 0.14, y);
              float skyClearMask = (1.0 - cloudAlpha) * (1.0 - pow(sunCos, 4.0) * 0.75);
              float starGain = 1.65;
            #else
              float zenithMask = smoothstep(starMinY, mix(0.62, 0.16, strat), y);
              float skyClearMask = (1.0 - cloudAlpha) * (1.0 - pow(sunCos, 1.5));
              float starGain = mix(0.95, 1.45, strat);
            #endif
            vec3 starCol = mix(vec3(0.85, 0.92, 1.15), vec3(1.15, 0.96, 0.80), fract(rnd * 73.1));
            col += starCol * starShape * twinkle * zenithMask * skyClearMask * starGain;
          }
        }

        // 5. Seamless Horizon Haze + 1984 SLAS Near-Black Sky / Subtle Emerald Seam
        float fogBand = exp(-abs(y) * mix(13.5, 28.0, strat));
        #ifdef IS_NIGHT
          vec3 nightHoriz = mix(uFogColor * 0.85, uFogColor * 1.05, smoothstep(-0.4, 0.8, sunDot));
          col = mix(col, nightHoriz, fogBand * 0.65);
          float slasMask = clamp(uSlas, 0.0, 1.0);
          if (slasMask > 0.001) {
            // Keep night sky near-black under SLAS while preserving crisp moon & stars
            vec3 slasSkyCol = vec3(0.0015, 0.0035, 0.009) + col * 0.92;
            col = mix(col, slasSkyCol, slasMask * 0.45);
            float slasSeam = exp(-abs(y) * 16.0);
            col = mix(col, vec3(0.012, 0.042, 0.022), slasSeam * slasMask * 0.65);
          }
        #else
          vec3 horizonFogCol = computeDayHorizonFog(uFogColor, sunDot, sunCos);
          vec3 stratLimbCol = mix(vec3(0.09, 0.22, 0.52), vec3(0.55, 0.34, 0.22), smoothstep(-0.2, 0.8, sunDot));
          horizonFogCol = mix(horizonFogCol, stratLimbCol, strat);
          col = mix(col, horizonFogCol, fogBand * mix(0.82, 0.65, strat));
        #endif

        float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(max(col, 0.0) + dither, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
}

/**
 * Creates the view-rotation-locked 12-triangle procedural sky dome.
 * Fog color/density (including stratospheric altitude falloff) is owned by
 * `worldManager.updateLighting()` so terrain, water, and sky never diverge.
 */
export function createSunsetSkyDome(scene, fogHex = 0x9a463d, { alpine = false, night = false } = {}) {
  const baseFogDensity = night ? 0.00142 : alpine ? 0.00084 : 0.00132;
  scene.fog = new THREE.FogExp2(fogHex, baseFogDensity);

  const skyGeo = new THREE.BoxGeometry(2, 2, 2);
  const skyMat = createSunsetSkyMaterial(fogHex, alpine, night);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'Procedural_Sky_Dome';
  skyDome.frustumCulled = false;
  skyDome.renderOrder = 100;
  skyDome.matrixAutoUpdate = false;
  skyDome.updateMatrix();
  scene.add(skyDome);

  return {
    group: skyDome,
    setSlasMix(mix) {
      skyMat.uniforms.uSlas.value = Math.max(0, Math.min(1, mix));
    },
    update(dt, playerPos) {
      skyMat.uniforms.uTime.value += dt;
      skyMat.uniforms.uStratosphere.value = smoothstep(900, 5100, playerPos.y);
    },
    dispose() {
      scene.remove(skyDome);
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}
