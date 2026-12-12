/**
 * Shared GLSL noise, derivative, and atmospheric scattering chunks reused
 * across sky.js, aerialFog.js, and lakeWater.js.
 */

export const GLSL_HASH12 = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const GLSL_HASH13 = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const GLSL_VNOISE = /* glsl */ `
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/**
 * Analytic value noise with exact partial derivatives:
 * returns vec3(value, dValue/dx, dValue/dy).
 */
export const GLSL_VNOISE_DERIV = /* glsl */ `
vec3 vnoiseDeriv(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  return vec3(
    a + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
    (k1 + k3 * u.y) * du.x,
    (k2 + k3 * u.x) * du.y
  );
}
`;

/**
 * Shared golden-hour directional Mie inscattering + twilight horizon fog tint.
 * Uses fast multiply chains instead of pow(..., 3.0) and pow(..., 10.0).
 */
export const GLSL_DAY_HORIZON_MIE = /* glsl */ `
vec3 computeDayHorizonFog(vec3 baseFog, float sunDot, float sunCos) {
  vec3 twilightFog = baseFog * vec3(0.68, 0.64, 1.08) + vec3(0.035, 0.020, 0.075);
  vec3 sunwardFog = baseFog * vec3(1.28, 1.06, 0.72);
  vec3 col = mix(twilightFog, sunwardFog, smoothstep(-0.55, 0.75, sunDot));
  float c2 = sunCos * sunCos;
  float c3 = c2 * sunCos;
  float c4 = c2 * c2;
  float c10 = c4 * c4 * c2;
  col += vec3(0.42, 0.21, 0.06) * c3 + vec3(0.45, 0.26, 0.08) * c10;
  return col;
}
`;
