import { patchAerialFogShader } from './aerialFog.js';

/**
 * Shared triplanar slope-blended terrain shader patcher for both Monument Valley
 * desert mesas and Lake Hemet alpine granite slopes.
 *
 * Optimizations vs unguarded triplanar shaders:
 *  - Normalizes world normal and computes slope blend + cubic axis weights once
 *    per fragment instead of duplicating across map and normal stages.
 *  - Guards cliff/rock texture & normal fetches behind `if (trCliffBlend > 0.001)`
 *    and floor fetches behind `if (trCliffBlend < 0.999)` so flat valley pixels
 *    skip 8 cliff texture fetches.
 *  - Replaces `pow(abs(n), 3.0)` with `a * a * a`.
 *  - Guards `normalize(rockSum)` with `length(rockSum) > 0.0001` to prevent
 *    Apple Metal NaN black-triangle artifacts on flat normals.
 */
export function patchTriplanarTerrainMaterial(
  material,
  {
    cliffMap,
    cliffNormalMap,
    aerialFogUniforms,
    cacheKey = 'triplanar-terrain-v3',
    floorUvScale = 0.028,
    cliffUvScale = 0.030,
    cliffBlendMin = 0.64,
    cliffBlendMax = 0.80,
    floorMacroOffset = [0.37, 0.21],
    cliffXMacroOffset = [0.29, 0.13],
    cliffZMacroOffset = [0.53, 0.19],
    wetShoreline = false,
  }
) {
  const fUv = floorUvScale.toFixed(4);
  const cUv = cliffUvScale.toFixed(4);
  const bMin = cliffBlendMin.toFixed(4);
  const bMax = cliffBlendMax.toFixed(4);
  const fOff = `vec2( ${floorMacroOffset[0].toFixed(2)}, ${floorMacroOffset[1].toFixed(2)} )`;
  const cxOff = `vec2( ${cliffXMacroOffset[0].toFixed(2)}, ${cliffXMacroOffset[1].toFixed(2)} )`;
  const czOff = `vec2( ${cliffZMacroOffset[0].toFixed(2)}, ${cliffZMacroOffset[1].toFixed(2)} )`;
  const wetChunk = wetShoreline
    ? `\n  float trWet = 1.0 - smoothstep( -0.15, 1.45, vTrWorldPos.y );\n  diffuseColor.rgb *= mix( 1.0, 0.56, trWet );`
    : '';

  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: cliffMap };
    shader.uniforms.uCliffNormalMap = { value: cliffNormalMap };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTrWorldPos;
varying vec3 vTrWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 trWp = modelMatrix * vec4( transformed, 1.0 );
vTrWorldPos = trWp.xyz;
vTrWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uCliffMap;
uniform sampler2D uCliffNormalMap;
varying vec3 vTrWorldPos;
varying vec3 vTrWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `vec3 trWN = normalize( vTrWorldNormal );
float trCliffBlend = 1.0 - smoothstep( ${bMin}, ${bMax}, abs( trWN.y ) );
float trWX = 0.0;
float trWZ = 0.0;
vec2 trFloorMicroUv = vTrWorldPos.xz * ${fUv};
vec2 trWallXMicro = vec2( vTrWorldPos.z, vTrWorldPos.y ) * ${cUv};
vec2 trWallZMicro = vec2( vTrWorldPos.x, vTrWorldPos.y ) * ${cUv};
if ( trCliffBlend > 0.001 ) {
  float ax = abs( trWN.x );
  float az = abs( trWN.z );
  float wx3 = ax * ax * ax;
  float wz3 = az * az * az;
  float wSum = max( wx3 + wz3, 0.0001 );
  trWX = wx3 / wSum;
  trWZ = wz3 / wSum;
}
#ifdef USE_MAP
  vec4 trFloorCol = vec4( 1.0 );
  if ( trCliffBlend < 0.999 ) {
    vec2 trFloorMacroUv = trFloorMicroUv * 0.17 + ${fOff};
    trFloorCol = mix( texture2D( map, trFloorMicroUv ), texture2D( map, trFloorMacroUv ), 0.42 );
  }
  vec4 trSurfaceCol = trFloorCol;
  if ( trCliffBlend > 0.001 ) {
    vec4 trCliffX = mix(
      texture2D( uCliffMap, trWallXMicro ),
      texture2D( uCliffMap, trWallXMicro * 0.17 + ${cxOff} ),
      0.40
    );
    vec4 trCliffZ = mix(
      texture2D( uCliffMap, trWallZMicro ),
      texture2D( uCliffMap, trWallZMicro * 0.17 + ${czOff} ),
      0.40
    );
    vec4 trCliffCol = trCliffX * trWX + trCliffZ * trWZ;
    trSurfaceCol = trCliffBlend >= 0.999 ? trCliffCol : mix( trFloorCol, trCliffCol, trCliffBlend );
  }
  diffuseColor *= trSurfaceCol;${wetChunk}
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#if defined( USE_NORMALMAP_TANGENTSPACE )
  vec3 trFloorWorldN = trWN;
  if ( trCliffBlend < 0.999 ) {
    vec3 trFNMicro = texture2D( normalMap, trFloorMicroUv ).xyz * 2.0 - 1.0;
    vec3 trFNMacro = texture2D( normalMap, trFloorMicroUv * 0.17 + ${fOff} ).xyz * 2.0 - 1.0;
    vec2 trFNXY = ( trFNMicro.xy * 0.68 + trFNMacro.xy * 0.32 ) * normalScale;
    trFloorWorldN = normalize( trWN + vec3( trFNXY.x, 0.0, trFNXY.y ) * 0.55 );
  }
  vec3 trBlendedWorldN = trFloorWorldN;
  if ( trCliffBlend > 0.001 ) {
    vec3 trCNX = mix(
      texture2D( uCliffNormalMap, trWallXMicro ).xyz * 2.0 - 1.0,
      texture2D( uCliffNormalMap, trWallXMicro * 0.17 + ${cxOff} ).xyz * 2.0 - 1.0,
      0.34
    );
    vec3 trCNZ = mix(
      texture2D( uCliffNormalMap, trWallZMicro ).xyz * 2.0 - 1.0,
      texture2D( uCliffNormalMap, trWallZMicro * 0.17 + ${czOff} ).xyz * 2.0 - 1.0,
      0.34
    );
    vec3 trCliffWorldNX = normalize( trWN + vec3( 0.0, trCNX.y, -trCNX.x * sign( trWN.x + 0.0001 ) ) * normalScale.x * 0.65 );
    vec3 trCliffWorldNZ = normalize( trWN + vec3( trCNZ.x * sign( trWN.z + 0.0001 ), trCNZ.y, 0.0 ) * normalScale.x * 0.65 );
    vec3 trCliffSum = trCliffWorldNX * trWX + trCliffWorldNZ * trWZ;
    vec3 trCliffWorldN = length( trCliffSum ) > 0.0001 ? normalize( trCliffSum ) : trWN;
    trBlendedWorldN = trCliffBlend >= 0.999 ? trCliffWorldN : normalize( mix( trFloorWorldN, trCliffWorldN, trCliffBlend ) );
  }
  normal = normalize( ( viewMatrix * vec4( trBlendedWorldN, 0.0 ) ).xyz );
#endif`
      );

    patchAerialFogShader(shader, aerialFogUniforms, { worldPosVar: 'vTrWorldPos' });
  };
}
