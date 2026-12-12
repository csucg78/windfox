import * as THREE from 'three';
import { GLSL_HASH12, GLSL_VNOISE, GLSL_VNOISE_DERIV } from '../shaderChunks.js';
import { LAKE_CX, LAKE_CZ, LAKE_Z_STRETCH, WATER_LEVEL, sampleShoreRadius } from './lakeTerrainMath.js';

function buildContouredLakeWaterGeometry(segments = 96) {
  const positions = new Float32Array((segments + 1) * 3);
  const indices = [];
  positions[0] = 0;
  positions[1] = 0;
  positions[2] = 0;

  for (let i = 0; i < segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    const r = sampleShoreRadius(ang) + 10.0;
    const base = (i + 1) * 3;
    positions[base] = Math.cos(ang) * r;
    positions[base + 1] = 0;
    positions[base + 2] = Math.sin(ang) * r * LAKE_Z_STRETCH;

    const next = i + 1 < segments ? i + 2 : 1;
    indices.push(0, next, i + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function createAlpineWaterMaterial(sunDir, fogColor) {
  const sunNorm = sunDir.clone().normalize();
  const sunXZ = new THREE.Vector2(sunNorm.x, sunNorm.z).normalize();

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunNorm },
      uSunXZ: { value: sunXZ },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: 0.00084 },
      uLakeCenter: { value: new THREE.Vector2(LAKE_CX, LAKE_CZ) },
      uLakeZStretch: { value: LAKE_Z_STRETCH },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec2 uSunXZ;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec2 uLakeCenter;
      uniform float uLakeZStretch;
      varying vec3 vWorldPos;

      ${GLSL_HASH12}
      ${GLSL_VNOISE}
      ${GLSL_VNOISE_DERIV}

      vec3 waterHeightAndGrad(vec2 p, float t, float detailAtten) {
        vec2 warp = vec2(
          vnoise(p * 0.026 + vec2(t * 0.06, -t * 0.04)),
          vnoise(p * 0.026 + vec2(-t * 0.05 + 17.3, t * 0.07 - 9.1))
        ) - 0.5;
        vec2 wp = p + warp * 5.5;

        mat2 breezeRot = mat2(0.84, -0.54, 0.54, 0.84);
        mat2 breezeRotT = mat2(0.84, 0.54, -0.54, 0.84);
        vec2 bp = (breezeRot * wp) * vec2(1.0, 1.75);

        mat2 octRot = mat2(0.80, -0.60, 0.60, 0.80);
        mat2 octRotT = mat2(0.80, 0.60, -0.60, 0.80);
        mat2 octRot2 = mat2(0.28, -0.96, 0.96, 0.28);
        mat2 octRot2T = mat2(0.28, 0.96, -0.96, 0.28);

        vec3 d1 = vnoiseDeriv(bp * 0.048 + vec2(t * 0.24, -t * 0.14));
        float h = d1.x * 0.42;
        vec2 gradBp = d1.yz * (0.048 * 0.42);

        vec2 r1bp = octRot * bp;
        vec3 d2 = vnoiseDeriv(r1bp * 0.125 + vec2(-t * 0.34, t * 0.27));
        float s2 = d2.x * 2.0 - 1.0;
        float n2 = mix(d2.x, 1.0 - abs(s2), 0.45);
        float dn2 = 0.55 - 0.90 * clamp(s2 * 6.0, -1.0, 1.0);
        h += n2 * 0.28;
        gradBp += (octRotT * d2.yz) * (0.125 * dn2 * 0.28);

        float w3 = 0.18 * (0.35 + 0.65 * detailAtten);
        vec3 d3 = vnoiseDeriv((octRot2 * bp) * 0.29 + vec2(t * 0.48, t * 0.36));
        float s3 = d3.x * 2.0 - 1.0;
        float n3 = mix(d3.x, 1.0 - abs(s3), 0.45);
        float dn3 = 0.55 - 0.90 * clamp(s3 * 6.0, -1.0, 1.0);
        h += n3 * w3;
        gradBp += (octRot2T * d3.yz) * (0.29 * dn3 * w3);

        if (detailAtten > 0.01) {
          float w4 = 0.12 * detailAtten;
          vec3 d4 = vnoiseDeriv(r1bp * 0.64 + vec2(-t * 0.65, -t * 0.42));
          h += d4.x * w4;
          gradBp += (octRotT * d4.yz) * (0.64 * w4);
        }

        vec2 gradW = breezeRotT * (gradBp * vec2(1.0, 1.75));
        return vec3(h, gradW.x, gradW.y);
      }

      void main() {
        vec2 wp = vWorldPos.xz;
        float t = uTime;
        vec3 viewVec = cameraPosition - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.0001);

        vec2 lRel = vec2(wp.x - uLakeCenter.x, (wp.y - uLakeCenter.y) / uLakeZStretch);
        float lR = length(lRel);
        float lAng = atan(lRel.y, lRel.x);
        float shoreR =
          194.0 +
          sin(lAng * 2.0 + 0.7) * 24.0 +
          cos(lAng * 3.0 - 0.5) * 16.0 +
          sin(lAng * 5.0 + 1.1) * 8.0;
        float shoreDist = max(0.0, shoreR - lR);
        float depthT = smoothstep(0.0, 26.0, shoreDist);

        float g1 = vnoise(wp * 0.0062 + t * vec2(0.022, -0.015));
        mat2 gustRot = mat2(0.84, -0.54, 0.54, 0.84);
        float g2 = vnoise((gustRot * wp) * 0.0145 + t * vec2(-0.018, 0.026));
        float windRaw = smoothstep(0.24, 0.78, g1 * 0.62 + g2 * 0.38);
        float shelter = mix(0.32, 1.0, smoothstep(0.0, 26.0, shoreDist));
        float windGust = mix(0.16, 1.0, windRaw * shelter);

        float detailAtten = 1.0 - smoothstep(110.0, 540.0, dist);
        vec3 hg = waterHeightAndGrad(wp, t, detailAtten);
        float h0 = hg.x;
        float normalScale = mix(0.16, 0.78, windGust) / (1.0 + dist * 0.00085);
        vec3 N = normalize(vec3(-hg.y * normalScale, 1.0, -hg.z * normalScale));

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);

        vec3 shallowCol = vec3(0.022, 0.088, 0.115);
        vec3 deepWater = vec3(0.005, 0.021, 0.062);
        vec3 midBlue = vec3(0.015, 0.052, 0.122);
        float basinTone = vnoise(wp * 0.0085 + vec2(4.2, -7.1));
        vec3 deepBody = mix(deepWater, midBlue, clamp(0.32 + basinTone * 0.42 + (h0 - 0.5) * 0.38, 0.0, 1.0));
        deepBody *= mix(1.06, 0.84, windGust);
        vec3 col = mix(shallowCol, deepBody, depthT);

        vec3 R = reflect(-V, N);
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec2 reflXZ = length(R.xz) > 0.0001 ? normalize(R.xz) : vec2(0.0, -1.0);
        float sunHoriz = pow(max(dot(reflXZ, uSunXZ), 0.0), 2.5);
        vec3 mtnSilhouetteCol = vec3(0.028, 0.055, 0.085);
        vec3 horizonRefl = mix(vec3(0.10, 0.16, 0.25), vec3(0.42, 0.26, 0.14), sunHoriz);
        vec3 zenithRefl = vec3(0.04, 0.09, 0.21);
        vec3 skyReflect = mix(mtnSilhouetteCol, horizonRefl, smoothstep(0.02, 0.14, reflElev));
        skyReflect = mix(skyReflect, zenithRefl, smoothstep(0.14, 0.58, reflElev));
        col = mix(col, skyReflect, fresnel * mix(0.66, 0.48, windGust));

        if (shoreDist < 4.5) {
          float shoreNoise =
            vnoise(wp * 0.16 + vec2(t * 0.25, -t * 0.18)) * 0.65 +
            vnoise(wp * 0.42 - vec2(t * 0.35, t * 0.22)) * 0.35;
          float foamReach = 1.8 + shoreNoise * 2.4;
          float foamWave = 0.5 + 0.5 * sin(shoreDist * 2.3 - t * 2.2 + shoreNoise * 3.8 + h0 * 3.2);
          float foamMask = (1.0 - smoothstep(0.0, foamReach, shoreDist)) * (0.28 + 0.72 * foamWave) * smoothstep(0.22, 0.78, shoreNoise);
          col = mix(col, vec3(0.55, 0.64, 0.72), clamp(foamMask * 0.46, 0.0, 0.48));
        }

        float rDotS = max(dot(R, uSunDir), 0.0);
        float sunSpec = pow(rDotS, mix(190.0, 115.0, windGust));
        float sunSparkle = pow(rDotS, mix(36.0, 24.0, windGust));
        col += (vec3(1.85, 1.22, 0.54) * sunSpec + vec3(0.68, 0.40, 0.17) * sunSparkle) * mix(0.72, 1.18, windGust);

        float fogTerm = uFogDensity * dist;
        float fogFactor = 1.0 - exp(-fogTerm * fogTerm);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false,
  });
}

export function createLakeWaterSurface(scene, sunDirection, fogColor) {
  const geo = buildContouredLakeWaterGeometry(96);
  const mat = createAlpineWaterMaterial(sunDirection, fogColor);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Lake_Hemet_Water';
  mesh.position.set(LAKE_CX, WATER_LEVEL, LAKE_CZ);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  scene.add(mesh);

  return {
    update(clock, fog) {
      mat.uniforms.uTime.value = clock;
      if (fog) {
        mat.uniforms.uFogColor.value.copy(fog.color);
        mat.uniforms.uFogDensity.value = fog.density;
      }
    },
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}
