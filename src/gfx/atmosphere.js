/** Precomputed atmosphere: transmittance, multiple scattering, sky dome, irradiance and aerial perspective. */
import * as THREE from 'three';
import { FullscreenPass, target } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, MULTI_SCATTER, SKY_LOOKUP, LAND, CLOUDS } from './glsl.js';
import { SUN_POWER, WORLD } from '../config.js';

const TRANSMITTANCE = `${ATMOSPHERE}
in vec2 vUv; out vec4 color;
void main() {
  float H = sqrt(RT * RT - RG * RG), rho = H * vUv.y, r = sqrt(rho * rho + RG * RG);
  float lo = RT - r, d = lo + vUv.x * (rho + H - lo);
  float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 depth = vec3(0.0); const int N = 40;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N) * d;
    depth += medium(sqrt(r * r + t * t + 2.0 * r * mu * t) - RG).extinction * d / float(N);
  }
  color = vec4(exp(-depth), 1.0);
}`;

const MULTIPLE = `${ATMOSPHERE}
in vec2 vUv; out vec4 color;
void main() {
  float muSun = vUv.x * 2.0 - 1.0, r = RG + max(vUv.y * 100.0, 0.01);
  vec3 sunDir = vec3(sqrt(1.0 - muSun * muSun), muSun, 0.0), sum = vec3(0.0), transfer = vec3(0.0);
  for (int k = 0; k < 64; k++) {
    float a = 2.0 * PI * (float(k & 7) + 0.5) / 8.0, c = 1.0 - 2.0 * (float(k >> 3) + 0.5) / 8.0, s = sqrt(1.0 - c * c);
    vec3 dir = vec3(cos(a) * s, c, sin(a) * s), T = vec3(1.0);
    bool ground = hitsGround(r, c);
    float len = raySphere(r, c, ground ? RG : RT), dt = len / 20.0;
    for (int i = 0; i < 20; i++) {
      vec3 p = vec3(0.0, r, 0.0) + dir * (float(i) + 0.3) * dt;
      float pr = length(p), h = pr - RG; Medium m = medium(h);
      vec3 step_ = exp(-m.extinction * dt), scatter = m.rayleigh + m.mie, w = (1.0 - step_) / max(m.extinction, 1e-7) * T;
      sum += scatter * sunTransmittance(h, dot(p, sunDir) / pr) / (4.0 * PI) * w;
      transfer += scatter * w; T *= step_;
    }
    if (ground) { vec3 p = normalize(vec3(0.0, r, 0.0) + dir * len); sum += T * sunTransmittance(0.0, dot(p, sunDir)) * max(dot(p, sunDir), 0.0) * 0.2 / PI; }
  }
  color = vec4(sum / 64.0 / (1.0 - transfer / 64.0), 1.0);
}`;

/** Light scattered towards the camera along a ray, shared by the sky dome and the aerial volume. */
const SCATTER = `
vec3 inscatter(Medium m, vec3 p, float h, float vis, float pr, float pm) {
  float mu = dot(p, uSun) / length(p);
  return SUN_POWER * (sunTransmittance(h, mu) * vis * (m.rayleigh * pr + m.mie * pm) + multiScatter(h, mu) * (m.rayleigh + m.mie) * mix(0.6, 1.0, vis));
}`;

const SKY = `${ATMOSPHERE}${MULTI_SCATTER}${SCATTER}
uniform vec3 uCam;
in vec2 vUv; out vec4 color;
void main() {
  float h0 = max(uCam.y * 1e-3, 0.002), r = RG + h0, x = vUv.y * 2.0 - 1.0;
  float e = sign(x) * x * x * PI * 0.5 - acos(RG / r), az = vUv.x * PI;
  vec2 s = normalize(uSun.xz + 1e-6);
  vec3 dir = vec3(cos(e) * (s * cos(az) + vec2(-s.y, s.x) * sin(az)), sin(e)).xzy;
  bool ground = hitsGround(r, dir.y) ;
  float len = raySphere(r, dir.y, ground ? RG : RT), c = dot(dir, uSun);
  float pr = phaseRayleigh(c), pm = phaseMie(c, 0.8);
  vec3 L = vec3(0.0), T = vec3(1.0); float t = 0.0; const int N = 40;
  for (int i = 0; i < N; i++) {
    float a = float(i + 1) / float(N), next = a * a * len, dt = next - t;
    vec3 p = vec3(0.0, r, 0.0) + dir * (t + dt * 0.4); float h = length(p) - RG; Medium m = medium(h);
    vec3 k = exp(-m.extinction * dt);
    L += T * inscatter(m, p, h, 1.0, pr, pm) * (1.0 - k) / max(m.extinction, 1e-7); T *= k; t = next;
  }
  if (ground) L += T * SUN_POWER * sunTransmittance(0.0, uSun.y) * max(uSun.y, 0.0) * vec3(0.04, 0.05, 0.055) / PI;
  color = vec4(L, 1.0);
}`;

const IRRADIANCE = `${ATMOSPHERE}${SKY_LOOKUP}
uniform vec3 uCam;
in vec2 vUv; out vec4 color;
void main() {
  float c = vUv.x * 2.0 - 1.0; vec3 n = vec3(sqrt(max(1.0 - c * c, 0.0)), c, 0.0), sum = vec3(0.0);
  vec3 ground = SUN_POWER * sunTransmittance(0.2, uSun.y) * max(uSun.y, 0.0) * vec3(0.07, 0.075, 0.07) / PI;
  const int N = 256;
  for (int i = 0; i < N; i++) {
    float y = 1.0 - (float(i) + 0.5) * 2.0 / float(N), a = float(i) * 2.399963, s = sqrt(1.0 - y * y);
    vec3 d = vec3(cos(a) * s, y, sin(a) * s);
    sum += (y > 0.0 ? sky(d, uCam.y) : ground) * max(dot(n, d), 0.0);
  }
  color = vec4(sum * 4.0 * PI / float(N), 1.0);
}`;

const AERIAL_VOLUME = `${ATMOSPHERE}${MULTI_SCATTER}${SCATTER}${LAND}${CLOUDS}
uniform vec3 uCam; uniform mat4 uInverseViewProjection;
in vec2 vUv; out vec4 color;
void main() {
  float x = vUv.x * 32.0, slice = floor(x);
  vec2 uv = (vec2(x - slice, vUv.y) - 0.5 / 32.0) * (32.0 / 31.0);
  vec4 q = uInverseViewProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 dir = normalize(q.xyz / q.w);
  float w = (slice + 1.0) / 32.0, len = w * w * 100.0, r = RG + max(uCam.y * 1e-3, 0.002);
  float c = dot(dir, uSun), pr = phaseRayleigh(c), pm = phaseMie(c, 0.8);
  int N = 6 + int(slice) * 3 / 4; vec3 L = vec3(0.0), T = vec3(1.0); float t = 0.0;
  for (int i = 0; i < N; i++) {
    float a = float(i + 1) / float(N), next = a * a * len, dt = next - t, m0 = t + dt * 0.5;
    vec3 p = vec3(0.0, r, 0.0) + dir * m0; float h = max(length(p) - RG, 0.0); Medium m = medium(h);
    vec3 world = vec3(uCam.x + dir.x * m0 * 1e3, h * 1e3, uCam.z + dir.z * m0 * 1e3);
    float vis = terrainSun(world.xz, world.y) * mix(0.35, 1.0, cloudSun(world));
    vec3 k = exp(-m.extinction * dt);
    L += T * inscatter(m, p, h, vis, pr, pm) * (1.0 - k) / max(m.extinction, 1e-7); T *= k; t = next;
  }
  color = vec4(L, dot(T, vec3(1.0 / 3.0)));
}`;

export class Atmosphere {
  constructor() {
    this.targets = {
      transmittance: target(256, 64),
      multiple: target(32, 32),
      sky: target(192, 128),
      irradiance: target(32, 1),
      aerial: target(1024, 32),
    };
    const base = ['uSun', 'uHaze', 'tTransmittance'];
    this.passes = {
      transmittance: new FullscreenPass({ fragment: TRANSMITTANCE, uniforms: uniforms(['uSun', 'uHaze']) }),
      multiple: new FullscreenPass({ fragment: MULTIPLE, uniforms: uniforms(base) }),
      sky: new FullscreenPass({ fragment: SKY, uniforms: uniforms([...base, 'tMultiScatter', 'uCam']) }),
      irradiance: new FullscreenPass({ fragment: IRRADIANCE, uniforms: uniforms([...base, 'tSky', 'uCam']) }),
      aerial: new FullscreenPass({
        fragment: AERIAL_VOLUME,
        uniforms: uniforms([...base, 'tMultiScatter', 'uCam', 'uInverseViewProjection', 'uCloud', 'tCloudNoise',
          'tHeight', 'tSurface', 'tSediment', 'tShadow', 'tNoise']),
      }),
    };
    shared.tTransmittance.value = this.targets.transmittance.texture;
    shared.tMultiScatter.value = this.targets.multiple.texture;
    shared.tSky.value = this.targets.sky.texture;
    shared.tIrradiance.value = this.targets.irradiance.texture;
    shared.tAerial.value = this.targets.aerial.texture;
  }

  /** Moves the sun. Angles are in degrees; azimuth runs clockwise from north (-z). */
  setSun({ elevation, azimuth, haze }) {
    const e = THREE.MathUtils.degToRad(elevation), a = THREE.MathUtils.degToRad(azimuth);
    shared.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    shared.uHaze.value = haze;
    this.stale = true;
  }

  /** Refreshes the look-up tables. Sun-only tables are rebuilt just when the sun has moved. */
  update(renderer) {
    const { targets, passes } = this;
    if (this.stale) {
      passes.transmittance.render(renderer, targets.transmittance);
      passes.multiple.render(renderer, targets.multiple);
      this.stale = false;
    }
    passes.sky.render(renderer, targets.sky);
    passes.irradiance.render(renderer, targets.irradiance);
    passes.aerial.render(renderer, targets.aerial);
  }

  /** Sun colour at an altitude in metres, for the regular three.js light on the aircraft. */
  static sunColor(metres, out = new THREE.Color()) {
    const mu = shared.uSun.value.y, haze = shared.uHaze.value, R = WORLD.earthRadius / 1000, r = R + metres / 1000;
    const length = -r * mu + Math.sqrt(Math.max(r * r * (mu * mu - 1) + 6460 * 6460, 0)), depth = [0, 0, 0], N = 32;
    let t = 0;
    for (let i = 1; i <= N; i++) {
      const next = (i / N) ** 2 * length, dt = next - t, m = t + dt / 2;
      const h = Math.sqrt(r * r + m * m + 2 * r * mu * m) - R;
      const ray = Math.exp(-h / 8), mie = Math.exp(-h / 1.2) * haze * 4.44e-3, o3 = Math.max(0, 1 - Math.abs(h - 25) / 15);
      depth[0] += (5.802e-3 * ray + mie + 0.65e-3 * o3) * dt;
      depth[1] += (13.558e-3 * ray + mie + 1.881e-3 * o3) * dt;
      depth[2] += (33.1e-3 * ray + mie + 0.085e-3 * o3) * dt;
      t = next;
    }
    return out.setRGB(...depth.map((d) => SUN_POWER * Math.exp(-d)), THREE.LinearSRGBColorSpace);
  }
}
