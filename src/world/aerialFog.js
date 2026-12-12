import * as THREE from 'three';

/**
 * Shared uniform bundle for directional sun-scattering + height-based aerial
 * perspective fog. Updating `uAerialMix.value` (1 outside -> 0 inside Lair)
 * propagates automatically to every material using these uniforms.
 */
export function createAerialFogUniforms(sunDir, { night = false } = {}) {
  return {
    uSunDir: { value: sunDir.clone().normalize() },
    uAerialMix: { value: 1.0 },
    uNightMix: { value: night ? 1.0 : 0.0 },
    uSlasMix: { value: 0.0 },
  };
}

/**
 * Builds the `#include <fog_fragment>` replacement GLSL using the supplied
 * world-space position varying (defaults to `vFogWorldPos`).
 */
export function buildAerialFogFragmentChunk(worldPosVar = 'vFogWorldPos') {
  return `#ifdef USE_FOG
  #ifdef FOG_EXP2
    vec3 afViewVec = ${worldPosVar} - cameraPosition;
    float afDist = length(afViewVec);
    vec3 afViewDir = afViewVec / max(afDist, 0.0001);

    // Analytic ray-integrated height decay (~45m dust scale height):
    // dense warm desert dust pools in canyon basins while mesa tops and
    // stratospheric views (up to 89,000 ft) stay crisp without NaNs.
    float afH0 = max(cameraPosition.y, 0.0) * 0.022;
    float afH1 = max(${worldPosVar}.y, 0.0) * 0.022;
    float afDh = afH1 - afH0;
    float afHeightAvg = abs(afDh) > 0.001
      ? (exp(-min(afH0, 60.0)) - exp(-min(afH1, 60.0))) / afDh
      : exp(-min(0.5 * (afH0 + afH1), 60.0));
    float afHeightMod = mix(0.30, 1.18, clamp(afHeightAvg, 0.0, 1.0));

    float afEffDensity = fogDensity * mix(1.0, afHeightMod, uAerialMix);
    float afFogDist = mix(vFogDepth, afDist, uAerialMix);
    float fogFactor = 1.0 - exp(-afEffDensity * afEffDensity * afFogDist * afFogDist);

    // Directional Mie sun-inscattering (golden-amber) vs cool twilight purple-rose (blended to midnight blue at night)
    float afSunDot = dot(afViewDir, uSunDir);
    float afSunCos = max(afSunDot, 0.0);
    vec3 afTwilightFog = fogColor * vec3(0.68, 0.64, 1.08) + vec3(0.035, 0.020, 0.075);
    vec3 afSunwardFog = fogColor * vec3(1.28, 1.06, 0.72);
    vec3 afAerialDay = mix(afTwilightFog, afSunwardFog, smoothstep(-0.55, 0.75, afSunDot));
    afAerialDay += vec3(0.42, 0.21, 0.06) * pow(afSunCos, 3.0) + vec3(0.45, 0.26, 0.08) * pow(afSunCos, 10.0);
    vec3 afAerialNight = fogColor * mix(0.92, 1.18, smoothstep(-0.4, 0.8, afSunDot));
    vec3 afAerialCol = mix(afAerialDay, afAerialNight, clamp(uNightMix, 0.0, 1.0));
    vec3 afFinalFogColor = mix(fogColor, afAerialCol, uAerialMix);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    vec3 afFinalFogColor = fogColor;
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, afFinalFogColor, clamp(fogFactor, 0.0, 1.0));
  if (uSlasMix > 0.001) {
    float slasLum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
    float slasAmp = pow(clamp(slasLum * 3.8, 0.0, 1.0), 0.76);
    vec3 slasCol = mix(vec3(0.010, 0.028, 0.014), vec3(0.42, 0.88, 0.40), slasAmp);
    slasCol += vec3(0.18, 0.34, 0.22) * smoothstep(0.66, 1.0, slasAmp);
    vec3 slasHaze = vec3(0.025, 0.085, 0.045);
    slasCol = mix(slasCol, slasHaze, clamp(fogFactor * 0.55, 0.0, 0.65));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, slasCol, uSlasMix);
  }
#endif`;
}

/**
 * Patches an already-compiling Three.js shader with aerial perspective fog.
 * When `worldPosVar` is omitted, injects `varying vec3 vFogWorldPos` into both
 * vertex (with `#ifdef USE_INSTANCING` support) and fragment shaders.
 */
export function patchAerialFogShader(shader, sharedUniforms, { worldPosVar = null } = {}) {
  shader.uniforms.uSunDir = sharedUniforms.uSunDir;
  shader.uniforms.uAerialMix = sharedUniforms.uAerialMix;
  shader.uniforms.uNightMix = sharedUniforms.uNightMix || { value: 0.0 };
  shader.uniforms.uSlasMix = sharedUniforms.uSlasMix || { value: 0.0 };

  const posVar = worldPosVar || 'vFogWorldPos';

  if (!worldPosVar) {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFogWorldPos;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 afWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  afWp = instanceMatrix * afWp;
#endif
afWp = modelMatrix * afWp;
vFogWorldPos = afWp.xyz;`
      );
  }

  const fragHeader = worldPosVar
    ? `#include <common>
uniform vec3 uSunDir;
uniform float uAerialMix;
uniform float uNightMix;
uniform float uSlasMix;`
    : `#include <common>
uniform vec3 uSunDir;
uniform float uAerialMix;
uniform float uNightMix;
uniform float uSlasMix;
varying vec3 vFogWorldPos;`;

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', fragHeader)
    .replace('#include <fog_fragment>', buildAerialFogFragmentChunk(posVar));
}

/**
 * Reusable material hook: applies directional sun-scattering and height-based
 * aerial perspective fog to any Three.js material via `onBeforeCompile`,
 * safely chaining with any existing `onBeforeCompile` and `customProgramCacheKey`.
 */
export function applyAerialPerspectiveFog(material, sharedUniforms, options = {}) {
  const hasPrevCompile = Object.prototype.hasOwnProperty.call(material, 'onBeforeCompile');
  const prevOnBeforeCompile = hasPrevCompile ? material.onBeforeCompile : null;
  const hasPrevCacheKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey');
  const prevCacheKey = hasPrevCacheKey ? material.customProgramCacheKey : null;

  material.customProgramCacheKey = () =>
    `${prevCacheKey ? prevCacheKey.call(material) : 'std'}|aerial-fog-v3`;

  material.onBeforeCompile = (shader, renderer) => {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }
    patchAerialFogShader(shader, sharedUniforms, options);
  };

  material.needsUpdate = true;
  return material;
}
