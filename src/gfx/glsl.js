/** GLSL building blocks. Each chunk states the uniforms it needs, so shaders can be composed by concatenation. */
import { WORLD, SUN_POWER } from '../config.js';

const f = (n) => Number(n).toFixed(4);

/** Physically based atmosphere (after Hillaire 2020). Works in kilometres. */
export const ATMOSPHERE = `
uniform vec3 uSun;
uniform float uHaze;
uniform sampler2D tTransmittance;
const float RG = 6360.0, RT = 6460.0;
const vec3 SUN_POWER = vec3(${f(SUN_POWER)});

struct Medium { vec3 rayleigh; vec3 mie; vec3 extinction; };
Medium medium(float h) {
  Medium m;
  m.rayleigh = vec3(5.802, 13.558, 33.1) * 1e-3 * exp(-h / 8.0);
  float mie = exp(-h / 1.2) * uHaze;
  m.mie = vec3(3.996e-3) * mie;
  m.extinction = m.rayleigh + vec3(4.44e-3) * mie + vec3(0.65, 1.881, 0.085) * 1e-3 * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  return m;
}
float phaseRayleigh(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float phaseMie(float c, float g) {
  float k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);
  return k * (1.0 + c * c) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5);
}
/** Distance along a ray to a sphere around the planet centre, or -1. */
float raySphere(float r, float mu, float radius) {
  float d = r * r * (mu * mu - 1.0) + radius * radius;
  if (d < 0.0) return -1.0;
  d = sqrt(d);
  float near = -r * mu - d;
  return near > 0.0 ? near : max(-r * mu + d, -1.0);
}
bool hitsGround(float r, float mu) { return mu < 0.0 && r * r * (mu * mu - 1.0) + RG * RG >= 0.0; }
vec2 transmittanceUv(float r, float mu) {
  float H = sqrt(RT * RT - RG * RG), rho = sqrt(max(r * r - RG * RG, 0.0));
  float d = max(0.0, -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + RT * RT, 0.0)));
  float lo = RT - r, hi = rho + H;
  return vec2((d - lo) / (hi - lo), rho / H);
}
/** Sunlight left after its path through the air, at altitude h (km). */
vec3 sunTransmittance(float h, float mu) {
  float r = RG + max(h, 0.001);
  float horizon = -sqrt(max(1.0 - (RG / r) * (RG / r), 0.0));
  return texture(tTransmittance, transmittanceUv(r, mu)).rgb * smoothstep(horizon - 0.006, horizon + 0.006, mu);
}
vec3 sunLight(float metres) { return SUN_POWER * sunTransmittance(metres * 1e-3, uSun.y); }
`;

export const MULTI_SCATTER = `
uniform sampler2D tMultiScatter;
vec3 multiScatter(float h, float mu) { return texture(tMultiScatter, vec2(mu * 0.5 + 0.5, saturate(h / 100.0)) * (31.0 / 32.0) + 0.5 / 32.0).rgb; }
`;

/** Sky dome look-up. Texels crowd towards the horizon, where colour changes fastest. */
export const SKY_LOOKUP = `
uniform sampler2D tSky;
uniform sampler2D tIrradiance;
float horizonDip(float h) { return acos(clamp(RG / (RG + max(h, 0.0)), -1.0, 1.0)); }
vec3 sky(vec3 dir, float metres) {
  float e = asin(clamp(dir.y, -1.0, 1.0)) + horizonDip(metres * 1e-3);
  float v = 0.5 + 0.5 * sign(e) * sqrt(min(abs(e) / (PI * 0.5), 1.0));
  vec2 a = normalize(dir.xz + 1e-6), b = normalize(uSun.xz + 1e-6);
  float u = acos(clamp(dot(a, b), -1.0, 1.0)) / PI;
  return texture(tSky, vec2(u, clamp(v, 0.005, 0.995))).rgb;
}
/** Diffuse light from the whole sky and the lit ground onto a surface that faces n. */
vec3 skyIrradiance(vec3 n) { return texture(tIrradiance, vec2(n.y * 0.5 + 0.5, 0.5)).rgb; }
`;

/** Air between the camera and a point: rgb = scattered light, a = transmittance. */
export const AERIAL = `
uniform sampler2D tAerial;
const float AERIAL_SLICES = 32.0, AERIAL_RANGE = 100.0;
vec4 aerial(vec2 uv, float km) {
  float w = sqrt(saturate(km / AERIAL_RANGE)) * AERIAL_SLICES;
  float fade = min(w, 1.0);
  w = clamp(w - 1.0, 0.0, AERIAL_SLICES - 1.001);
  vec2 p = clamp(uv, 0.0, 1.0) * (31.0 / 32.0) + 0.5 / 32.0;
  float s = floor(w);
  vec4 a = texture(tAerial, vec2((p.x + s) / AERIAL_SLICES, p.y));
  vec4 b = texture(tAerial, vec2((p.x + s + 1.0) / AERIAL_SLICES, p.y));
  return mix(vec4(0.0, 0.0, 0.0, 1.0), mix(a, b, w - s), fade * fade);
}
`;

/** Landscape look-ups. Every coordinate is a wrapped world position in metres. */
export const LAND = `
uniform sampler2D tHeight;
uniform sampler2D tSurface;
uniform sampler2D tSediment;
uniform sampler2D tShadow;
uniform sampler2D tNoise;
const float WORLD_SIZE = ${f(WORLD.size)}, CELLS = ${f(WORLD.cells)}, EARTH = ${f(WORLD.earthRadius)};

/** Smooth (cubic B-spline) height from four bilinear taps. The CPU copy lives in sim/heightfield.js. */
float heightAt(vec2 xz) {
  vec2 p = xz / WORLD_SIZE * CELLS - 0.5, i = floor(p), t = p - i;
  vec2 t2 = t * t, t3 = t2 * t;
  vec2 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0, w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0, w3 = t3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / CELLS, b = (i + 1.5 + w3 / g1) / CELLS;
  return g0.y * (g0.x * textureLod(tHeight, a, 0.0).r + g1.x * textureLod(tHeight, vec2(b.x, a.y), 0.0).r)
       + g1.y * (g0.x * textureLod(tHeight, vec2(a.x, b.y), 0.0).r + g1.x * textureLod(tHeight, b, 0.0).r);
}
float curvature(vec2 rel) { return dot(rel, rel) / (2.0 * EARTH); }
/** 0 where a mountain hides the sun, 1 in full light. */
float terrainSun(vec2 xz, float y) {
  float ceilingY = textureLod(tShadow, xz / WORLD_SIZE, 0.0).r;
  return smoothstep(-25.0, 25.0, y - ceilingY);
}
/** Where conifers grow: low, not too steep, thinning out near the tree line and the shore. */
float forestMask(vec2 xz, float h, float up) {
  float patchy = textureLod(tNoise, xz / 5120.0, 0.0).r, fine = textureLod(tNoise, xz / 1280.0, 0.0).r;
  float line = 430.0 + (patchy - 0.5) * 620.0 + (fine - 0.5) * 200.0;
  return smoothstep(line, line - 130.0, h) * smoothstep(0.60, 0.76, up + (fine - 0.5) * 0.12) * smoothstep(5.0, 16.0, h)
       * smoothstep(0.30, 0.42, fine * 0.6 + patchy * 0.4 + 0.08);
}
`;

/** Volumetric cloud field and its shadow. */
export const CLOUDS = `
uniform vec4 uCloud;
uniform sampler3D tCloudNoise;
float cloudCover(vec2 xz) {
  vec2 p = xz + vec2(uCloud.w, uCloud.w * 0.35);
  float n = textureLod(tNoise, p / 81920.0, 0.0).r * 0.6 + textureLod(tNoise, p / 20480.0 + 0.37, 0.0).r * 0.4;
  return smoothstep(0.66 - uCloud.x * 0.5, 0.92 - uCloud.x * 0.5, n);
}
float remap(float v, float a, float b) { return saturate((v - a) / (b - a)); }
/** Cumulus: flat bases, domed tops, billows cut from 3D noise. */
float cloudDensity(vec3 p, float cover, bool detailed) {
  float y = (p.y - uCloud.y) / (uCloud.z - uCloud.y);
  if (y <= 0.0 || y >= 1.0 || cover < 0.01) return 0.0;
  vec3 q = p + vec3(uCloud.w * 1.3, 0.0, uCloud.w * 0.4);
  float base = textureLod(tCloudNoise, q / 10240.0, 0.0).r * 0.55 + textureLod(tCloudNoise, q / 4096.0 + 0.3, 0.0).r * 0.45;
  float dome = y / mix(0.45, 1.0, cover), profile = smoothstep(0.0, 0.06, y) * (1.0 - dome * dome * dome);
  float d = remap(base + 0.42 * cover - 0.42 + 0.16 * (profile - 1.0), 0.40, 0.56) * step(0.0, profile) * smoothstep(0.0, 0.06, y);
  if (d <= 0.0 || !detailed) return d;
  float detail = textureLod(tCloudNoise, q / 1280.0, 0.0).g * 0.62 + textureLod(tCloudNoise, q / 409.6, 0.0).g * 0.38;
  detail = mix(1.0 - detail, detail, saturate(y * 6.0));
  return remap(d, (1.0 - detail) * 0.85, 1.0);
}
float cloudSun(vec3 p) {
  float lift = (mix(uCloud.y, uCloud.z, 0.25) - p.y) / max(uSun.y, 0.08);
  return lift < 0.0 ? 1.0 : mix(1.0, 0.18, smoothstep(0.15, 0.75, cloudCover(p.xz + uSun.xz * lift)));
}
`;

export const HASH = `
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;
