/** Tiling noise textures, generated once on the GPU at start-up. */
import * as THREE from 'three';
import { FullscreenPass, target } from './pass.js';
import { shared } from './uniforms.js';

const GRADIENT_NOISE = `
uvec3 pcg(uvec3 v) {
  v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v;
}
vec3 rand3(ivec3 p, int period, int seed) { return vec3(pcg(uvec3(((p % period) + period) % period + seed * 101))) / 4294967295.0; }
float perlin(vec3 p, int period, int seed) {
  ivec3 i = ivec3(floor(p)); vec3 f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float n[8];
  for (int k = 0; k < 8; k++) { ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2); n[k] = dot(rand3(i + o, period, seed) * 2.0 - 1.0, f - vec3(o)); }
  return mix(mix(mix(n[0], n[1], u.x), mix(n[2], n[3], u.x), u.y), mix(mix(n[4], n[5], u.x), mix(n[6], n[7], u.x), u.y), u.z);
}
/** 1 at cell centres, 0 far from them. */
float worley(vec3 p, int period, int seed) {
  ivec3 i = ivec3(floor(p)); vec3 f = fract(p); float d = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z); vec3 q = vec3(o) + rand3(i + o, period, seed) - f; d = min(d, dot(q, q));
  }
  return 1.0 - sqrt(d);
}
float fbm(vec3 p, int f, int octaves, int seed) {
  float a = 0.5, s = 0.0; for (int i = 0; i < octaves; i++) { s += a * perlin(p * float(f), f, seed + i); a *= 0.5; f *= 2; } return s;
}
float cells(vec3 p, int f, int seed) { return worley(p * float(f), f, seed) * 0.625 + worley(p * float(f * 2), f * 2, seed + 1) * 0.25 + worley(p * float(f * 4), f * 4, seed + 2) * 0.125; }
`;

/** R = soft fractal noise, G = cellular noise, B and A = slope of a rough surface. */
const SURFACE_NOISE = `${GRADIENT_NOISE}
in vec2 vUv; out vec4 color;
float rough(vec2 p) { vec3 q = vec3(p, 0.5); return fbm(q, 8, 7, 20) + 0.25 * (1.0 - abs(fbm(q, 12, 5, 40)) * 4.0); }
void main() {
  vec3 p = vec3(vUv, 0.5); float e = 1.0 / 1024.0, h = rough(vUv);
  vec2 slope = vec2(rough(vUv + vec2(e, 0.0)) - h, rough(vUv + vec2(0.0, e)) - h) / e;
  color = vec4(saturate(fbm(p, 4, 7, 1) * 1.15 + 0.5), saturate(cells(p, 6, 9) * 1.15), saturate(slope * 0.022 + 0.5));
}`;

/** R = billowing cloud shape, G = wispy detail. */
const CLOUD_NOISE = `${GRADIENT_NOISE}
uniform float uSlice; in vec2 vUv; out vec4 color;
void main() {
  vec3 p = vec3(vUv, uSlice);
  float w = cells(p, 4, 3), soft = saturate(fbm(p, 4, 5, 11) * 1.1 + 0.55);
  color = vec4(saturate((soft - (w - 1.0)) / (2.0 - w) * 0.55 + w * 0.5), cells(p, 6, 31), 0.0, 1.0);
}`;

const CLOUD_SIZE = 96;

export function createNoise(renderer) {
  const flat = target(1024, 1024, {
    type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8,
  });
  new FullscreenPass({ fragment: SURFACE_NOISE }).render(renderer, flat);
  shared.tNoise.value = flat.texture;

  const volume = new THREE.WebGL3DRenderTarget(CLOUD_SIZE, CLOUD_SIZE, CLOUD_SIZE, { depthBuffer: false });
  Object.assign(volume.texture, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  });
  const slices = new FullscreenPass({ fragment: CLOUD_NOISE, uniforms: { uSlice: { value: 0 } } });
  for (let i = 0; i < CLOUD_SIZE; i++) {
    slices.material.uniforms.uSlice.value = (i + 0.5) / CLOUD_SIZE;
    slices.render(renderer, volume, i);
  }
  shared.tCloudNoise.value = volume.texture;
}
