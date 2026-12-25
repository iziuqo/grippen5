/** Volumetric clouds: ray-marched at low resolution, then accumulated over time to remove the noise. */
import * as THREE from 'three';
import { FullscreenPass } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP, AERIAL, LAND, CLOUDS, HASH } from './glsl.js';

const MARCH = `${ATMOSPHERE}${SKY_LOOKUP}${AERIAL}${LAND}${CLOUDS}${HASH}
#define STEPS __STEPS__
uniform vec3 uCam; uniform mat4 uInverseViewProjection; uniform sampler2D tDepth; uniform float uFrame;
in vec2 vUv; layout(location = 0) out vec4 color; layout(location = 1) out vec4 range;

/** Distances (km) at which a ray crosses the shell at altitude h (km), precise near the ground. */
vec2 shell(float y, float mu, float h) {
  float r = RG + y, b = r * mu, c = (y - h) * (2.0 * RG + y + h), d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  d = sqrt(d); float q = b > 0.0 ? -b - d : -b + d; float o = abs(q) > 1e-9 ? c / q : 0.0;
  return vec2(min(q, o), max(q, o));
}
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }

void main() {
  vec4 q = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 dir = normalize(q.xyz / q.w);
  float z = textureLod(tDepth, vUv, 0.0).r;
  vec4 s = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  float scene = z >= 1.0 ? 1e6 : length(s.xyz / s.w);
  color = vec4(0.0, 0.0, 0.0, 1.0); range = vec4(60.0, min(scene * 1e-3, 1000.0), 0.0, 1.0);

  float y = max(uCam.y * 1e-3, 0.0), base = uCloud.y * 1e-3, top = uCloud.z * 1e-3;
  vec2 lo = shell(y, dir.y, base), hi = shell(y, dir.y, top); float t0, t1;
  if (y < base) { if (lo.y <= 0.0) return; t0 = lo.y; t1 = hi.y; }
  else if (y > top) { if (hi.x <= 0.0) return; t0 = hi.x; t1 = lo.x > 0.0 ? lo.x : hi.y; }
  else { t0 = 0.0; t1 = lo.x > 0.0 ? lo.x : hi.y; }
  t0 *= 1e3; t1 = min(min(t1 * 1e3, scene), 70000.0);
  if (t0 >= t1) return;

  float c = dot(dir, uSun);
  float phase[3]; float g = 1.0;
  for (int i = 0; i < 3; i++) { phase[i] = mix(hg(c, 0.78 * g), hg(c, -0.22 * g), 0.42); g *= 0.5; }
  vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI, down = skyIrradiance(vec3(0.0, -1.0, 0.0)) / PI;
  vec3 L = vec3(0.0); float T = 1.0, weight = 0.0, depth = 0.0;
  float jitter = fract(ign(gl_FragCoord.xy) + uFrame * 0.61803399), t = t0; bool inside = false;
  t += jitter * clamp(t * 0.018, 45.0, 600.0);
  for (int i = 0; i < STEPS && t < t1 && T > 0.015; i++) {
    float dt = clamp(t * 0.018, 45.0, 600.0) * (88.0 / float(STEPS));
    vec3 p = vec3(uCam.x, uCam.y, uCam.z) + dir * t; p.y += curvature(dir.xz * t);
    float cover = cloudCover(p.xz);
    if (cover < 0.01) { t += dt * 2.0; continue; }
    float d = cloudDensity(p, cover, true);
    if (d > 0.0) {
      float sigma = d * 0.034, tau = 0.0, ls = 45.0; vec3 lp = p;
      for (int k = 0; k < 5; k++) { lp += uSun * ls; tau += cloudDensity(lp, cloudCover(lp.xz), k < 2) * ls * 0.034; ls *= 1.9; }
      float hy = saturate((p.y - uCloud.y) / (uCloud.z - uCloud.y)), lit = 0.0, a = 1.0, b = 1.0;
      for (int k = 0; k < 3; k++) { lit += a * phase[k] * exp(-tau * b); a *= 0.55; b *= 0.32; }
      float powder = mix(1.0, 1.0 - exp(-(tau + sigma * 60.0) * 1.6), 0.55 * saturate(0.6 - c * 0.5));
      vec3 S = sunLight(p.y) * terrainSun(p.xz, p.y) * lit * powder * 1.9 + mix(down * 0.7, up, hy) * mix(0.35, 1.0, hy) * 0.95;
      float k = exp(-sigma * dt);
      L += T * S * (1.0 - k); depth += T * (1.0 - k) * t; weight += T * (1.0 - k); T *= k;
    }
    t += dt;
  }
  if (weight < 1e-4) return;
  depth = depth / weight * 1e-3;
  vec4 air = aerial(vUv, depth);
  T = (T - 0.015) / 0.985; T = max(T, 0.0);
  color = vec4(L * air.a + air.rgb * (1.0 - T), T);
  range.x = depth;
}`;

const ACCUMULATE = `
uniform sampler2D tCurrent; uniform sampler2D tRange; uniform sampler2D tHistory;
uniform mat4 uInverseViewProjection; uniform mat4 uPrevious; uniform vec3 uMoved; uniform float uReset; uniform vec2 uTexel;
in vec2 vUv; out vec4 color;
void main() {
  vec4 now = texture(tCurrent, vUv), lo = now, hi = now, mean = vec4(0.0); 
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec4 s = texture(tCurrent, vUv + vec2(x, y) * uTexel); lo = min(lo, s); hi = max(hi, s); mean += s / 9.0; }
  vec4 q = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 p = uPrevious * vec4(normalize(q.xyz / q.w) * texture(tRange, vUv).x * 1e3 + uMoved, 1.0); vec2 uv = p.xy / p.w * 0.5 + 0.5;
  bool outside = p.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)));
  vec4 pad = (hi - lo) * 0.35 + 0.004;
  vec4 old = clamp(texture(tHistory, uv), lo - pad, hi + pad);
  color = outside || uReset > 0.5 ? mix(now, mean, 0.7) : mix(old, now, 0.09);
}`;

export class Clouds {
  constructor(depthTexture, steps) {
    const make = (count) => new THREE.WebGLRenderTarget(4, 4, { count, type: THREE.HalfFloatType, depthBuffer: false });
    this.current = make(2);
    this.history = [make(1), make(1)];
    this.march = new FullscreenPass({
      fragment: MARCH.replace('__STEPS__', steps),
      uniforms: uniforms(['uSun', 'uHaze', 'uCam', 'uCloud', 'uInverseViewProjection', 'tTransmittance', 'tSky', 'tIrradiance', 'tAerial',
        'tHeight', 'tSurface', 'tSediment', 'tShadow', 'tNoise', 'tCloudNoise'], { tDepth: { value: depthTexture }, uFrame: { value: 0 } }),
    });
    this.accumulate = new FullscreenPass({
      fragment: ACCUMULATE,
      uniforms: uniforms(['uInverseViewProjection'], {
        tCurrent: { value: this.current.textures[0] }, tRange: { value: this.current.textures[1] }, tHistory: { value: null },
        uPrevious: { value: new THREE.Matrix4() }, uMoved: { value: new THREE.Vector3() }, uReset: { value: 1 }, uTexel: { value: new THREE.Vector2() },
      }),
    });
    this.lastPosition = new THREE.Vector3();
  }

  get texture() { return this.history[0].texture; }
  get rangeTexture() { return this.current.textures[1]; }

  resize(width, height) {
    for (const t of [this.current, ...this.history]) t.setSize(width, height);
    this.accumulate.material.uniforms.uTexel.value.set(1 / width, 1 / height);
    this.reset();
  }

  /** Drops the history. Call after a camera cut. */
  reset() { this.accumulate.material.uniforms.uReset.value = 1; }

  render(renderer, position) {
    const u = this.accumulate.material.uniforms;
    this.march.material.uniforms.uFrame.value = (this.march.material.uniforms.uFrame.value + 1) % 1024;
    this.march.render(renderer, this.current);
    u.uMoved.value.subVectors(position, this.lastPosition);
    u.tHistory.value = this.history[0].texture;
    this.accumulate.render(renderer, this.history[1]);
    this.history.reverse();
    u.uPrevious.value.copy(shared.uViewProjection.value);
    u.uReset.value = 0;
    this.lastPosition.copy(position);
  }

  dispose() { for (const t of [this.current, ...this.history]) t.dispose(); }
}
