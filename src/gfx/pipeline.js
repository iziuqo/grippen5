/**
 * Frame graph. One frame is:
 *   atmosphere tables -> world (land, sea, distant objects) -> clouds -> composite with air and sky
 *   -> near scene (the aircraft and effects, multisampled) -> bloom -> grade -> antialias -> screen
 * The camera sits at the origin of both scenes; everything else is placed relative to it.
 */
import * as THREE from 'three';
import { FullscreenPass, target } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP, AERIAL, LAND, CLOUDS } from './glsl.js';
import { Atmosphere } from './atmosphere.js';
import { Clouds } from './clouds.js';
import { WORLD } from '../config.js';

const COMPOSITE = `${ATMOSPHERE}${SKY_LOOKUP}${AERIAL}
uniform sampler2D tWorld; uniform sampler2D tDepth; uniform sampler2D tClouds; uniform sampler2D tRange; uniform sampler2D tNoise;
uniform mat4 uInverseViewProjection; uniform vec3 uCam; uniform vec2 uCloudTexel; uniform float uTime;
in vec2 vUv; out vec4 color;

/** Upsamples clouds without letting them bleed over ridgelines. */
vec4 clouds(float km) {
  vec2 p = vUv / uCloudTexel - 0.5, i = floor(p), f = p - i; vec4 sum = vec4(0.0); float total = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k & 1, k >> 1), uv = (i + o + 0.5) * uCloudTexel, w = mix(1.0 - f, f, o);
    float z = texture(tRange, uv).y, a = (w.x * w.y + 1e-3) / (0.02 + abs(z - km) / max(min(z, km), 0.05));
    sum += texture(tClouds, uv) * a; total += a;
  }
  return sum / total;
}
void main() {
  float z = texture(tDepth, vUv).r;
  vec4 q = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vec3 dir = normalize(q.xyz / q.w), c; float km = 1000.0;
  if (z >= 1.0) {
    c = sky(dir, uCam.y);
    float mu = dot(dir, uSun), edge = 0.99998;
    if (dir.y > -0.06) {
      float disc = smoothstep(edge - 0.000006, edge + 0.000002, mu);
      c += sunLight(uCam.y) * disc * 900.0;
      /* High cirrus, thin enough to ignore as a volume. */
      if (dir.y > 0.01) {
        vec2 xz = uCam.xz + dir.xz / (dir.y + 0.03) * max(9500.0 - uCam.y, 200.0);
        float streak = texture(tNoise, xz / vec2(163840.0, 40960.0) + uTime * 1e-5).r, fine = texture(tNoise, xz / vec2(40960.0, 13653.0)).r;
        float ice = smoothstep(0.46, 0.85, streak * 0.7 + fine * 0.42) * smoothstep(0.01, 0.16, dir.y) * 0.55;
        c = mix(c, c * 0.75 + sunLight(9500.0) * (0.028 + 0.5 * pow(max(mu, 0.0), 24.0) * 0.12) + skyIrradiance(vec3(0.0, 1.0, 0.0)) * 0.05, ice);
      }
    }
  } else {
    vec4 p = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); km = length(p.xyz / p.w) * 1e-3;
    vec4 air = aerial(vUv, km); c = texture(tWorld, vUv).rgb * air.a + air.rgb;
  }
  vec4 cl = clouds(km);
  color = vec4(c * cl.a + cl.rgb, 1.0);
}`;

/** Fogs the near scene when the camera itself is inside a cloud. */
const NEAR_FOG = {
  vertex: `${ATMOSPHERE}${SKY_LOOKUP}${LAND}${CLOUDS}
  uniform vec3 uCam; uniform float uSubject; flat out vec4 vFog;
  void main() {
    float d = cloudDensity(uCam, cloudCover(uCam.xz), true);
    vFog = vec4((skyIrradiance(vec3(0.0, 1.0, 0.0)) + sunLight(uCam.y) * 0.25) / PI * 0.8, 1.0 - exp(-d * 0.05 * uSubject));
    gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
  }`,
  fragment: 'flat in vec4 vFog; out vec4 color; void main() { color = vFog; }',
};

const DOWNSAMPLE = `uniform sampler2D tInput; uniform vec2 uTexel; uniform float uFirst; in vec2 vUv; out vec4 color;
vec3 tap(vec2 o) { vec3 c = min(texture(tInput, vUv + o * uTexel).rgb, vec3(400.0)); return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.02) : c; }
void main() {
  vec3 c = tap(vec2(0.0)) * 0.125;
  c += (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.125;
  c += (tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0))) * 0.0625;
  c += (tap(vec2(-2.0, -2.0)) + tap(vec2(2.0, -2.0)) + tap(vec2(-2.0, 2.0)) + tap(vec2(2.0, 2.0))) * 0.03125;
  color = vec4(c, 1.0);
}`;

const UPSAMPLE = `uniform sampler2D tInput; uniform vec2 uTexel; in vec2 vUv; out vec4 color;
void main() {
  vec3 c = texture(tInput, vUv).rgb * 4.0;
  for (int i = -1; i <= 1; i += 2) c += (texture(tInput, vUv + vec2(i, 0) * uTexel).rgb + texture(tInput, vUv + vec2(0, i) * uTexel).rgb) * 2.0
    + texture(tInput, vUv + vec2(i, i) * uTexel).rgb + texture(tInput, vUv + vec2(i, -i) * uTexel).rgb;
  color = vec4(c / 16.0, 0.72);
}`;

const GRADE = `
uniform sampler2D tScene; uniform sampler2D tBloom; uniform float uExposure; uniform float uTime; uniform float uGrey; uniform float uFlash; uniform float uAspect;
in vec2 vUv; out vec4 color;
/** AgX display transform: keeps bright colours from clipping to harsh primaries. */
vec3 agx(vec3 c) {
  c = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * c;
  c = saturate((log2(max(c, 1e-10)) + 12.47393) / 16.5);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (pow(max(c, 0.0), vec3(1.22)) * 1.05 - l) * 1.2;                       /* contrast and saturation */
  c = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * c;
  return max(c, 0.0);
}
void main() {
  vec2 d = vUv - 0.5; float r = dot(d * vec2(uAspect, 1.0), d * vec2(uAspect, 1.0));
  vec3 c = texture(tScene, vUv).rgb;
  c = mix(c, texture(tBloom, vUv).rgb, 0.055);
  c = agx(c * uExposure * (1.0 - r * 0.28));
  float tunnel = smoothstep(1.25 - uGrey * 1.2, 0.35 - uGrey * 0.5, sqrt(r));      /* G-induced tunnel vision */
  c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 1.0 - saturate(uGrey * 1.2)) * mix(1.0, tunnel, step(0.001, uGrey));
  c += uFlash;
  float n = fract(sin(dot(vUv + fract(uTime), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  color = vec4(saturate(c) + n * 0.012, 1.0);
}`;

/** FXAA, after Lottes. Cleans up ridgelines and horizons that the multisampled near scene does not cover. */
const ANTIALIAS = `uniform sampler2D tInput; uniform vec2 uTexel; in vec2 vUv; out vec4 color;
float luma(vec2 o) { return dot(texture(tInput, vUv + o * uTexel).rgb, vec3(0.299, 0.587, 0.114)); }
void main() {
  float nw = luma(vec2(-1.0, -1.0)), ne = luma(vec2(1.0, -1.0)), sw = luma(vec2(-1.0, 1.0)), se = luma(vec2(1.0, 1.0)), m = luma(vec2(0.0));
  float lo = min(m, min(min(nw, ne), min(sw, se))), hi = max(m, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.03, hi * 0.11)) { color = texture(tInput, vUv); return; }
  vec2 d = vec2(sw + se - nw - ne, nw + sw - ne - se);
  d = clamp(d / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * 0.03125, 1.0 / 128.0)), -8.0, 8.0) * uTexel;
  vec3 a = 0.5 * (texture(tInput, vUv - d / 6.0).rgb + texture(tInput, vUv + d / 6.0).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture(tInput, vUv - d * 0.5).rgb + texture(tInput, vUv + d * 0.5).rgb);
  float l = dot(b, vec3(0.299, 0.587, 0.114)); color = vec4(l < lo || l > hi ? a : b, 1.0);
}`;

const BLOOM_LEVELS = 6;
const wrap = (v) => ((v % WORLD.size) + WORLD.size) % WORLD.size;

export class Pipeline {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.quality = quality;
    this.atmosphere = new Atmosphere();
    this.world = new THREE.Scene();
    this.near = new THREE.Scene();
    this.position = new THREE.Vector3();
    this.camera = new THREE.PerspectiveCamera(60, 1, 8, 130000);
    this.nearCamera = new THREE.PerspectiveCamera(60, 1, 0.15, 60000);
    this.subject = 18;                  // metres between camera and aircraft, for cloud fog
    this.build();
  }

  build() {
    const { quality } = this, input = () => ({ value: null }), vec2 = () => ({ value: new THREE.Vector2() });
    this.worldTarget = target(4, 4, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.worldTarget.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    this.sceneTarget = target(4, 4, { depthBuffer: true, samples: quality.msaa });
    this.gradeTarget = target(4, 4, { type: THREE.UnsignedByteType });
    this.bloom = Array.from({ length: BLOOM_LEVELS }, () => target(4, 4));
    const depth = this.worldTarget.depthTexture;
    this.clouds = new Clouds(depth, quality.cloudSteps);
    this.composite = new FullscreenPass({
      fragment: COMPOSITE,
      uniforms: uniforms(['uSun', 'uHaze', 'uCam', 'uTime', 'uInverseViewProjection', 'tTransmittance', 'tSky', 'tIrradiance', 'tAerial', 'tNoise'], {
        tWorld: { value: this.worldTarget.texture }, tDepth: { value: depth }, tClouds: input(), tRange: input(), uCloudTexel: vec2() }),
    });
    this.fog = new FullscreenPass({
      ...NEAR_FOG, transparent: true, blending: THREE.NormalBlending,
      uniforms: uniforms(['uSun', 'uHaze', 'uCam', 'uCloud', 'tTransmittance', 'tSky', 'tIrradiance', 'tHeight', 'tSurface', 'tSediment', 'tShadow', 'tNoise', 'tCloudNoise'], { uSubject: { value: 18 } }),
    });
    this.down = new FullscreenPass({ fragment: DOWNSAMPLE, uniforms: { tInput: input(), uTexel: vec2(), uFirst: { value: 0 } } });
    this.up = new FullscreenPass({ fragment: UPSAMPLE, transparent: true, blending: THREE.NormalBlending, uniforms: { tInput: input(), uTexel: vec2() } });
    this.grade = new FullscreenPass({
      fragment: GRADE,
      uniforms: uniforms(['uTime'], { tScene: { value: this.sceneTarget.texture }, tBloom: { value: this.bloom[0].texture },
        uExposure: { value: 1 }, uGrey: { value: 0 }, uFlash: { value: 0 }, uAspect: { value: 1 } }),
    });
    this.antialias = new FullscreenPass({ fragment: ANTIALIAS, uniforms: { tInput: { value: this.gradeTarget.texture }, uTexel: vec2() } });
  }

  /** Swaps the quality preset and reallocates everything that depends on it. */
  setQuality(quality) {
    for (const t of [this.worldTarget, this.sceneTarget, this.gradeTarget, ...this.bloom, this.clouds]) t.dispose();
    this.quality = quality;
    this.build();
    this.resize(this.cssWidth, this.cssHeight, this.resolutionScale);
  }

  resize(cssWidth, cssHeight, scale = 1) {
    Object.assign(this, { cssWidth, cssHeight, resolutionScale: scale });
    const ratio = Math.min(window.devicePixelRatio, 2) * this.quality.pixelRatio * scale;
    const limited = Math.min(ratio, 2560 / Math.max(cssWidth, cssHeight));
    const w = Math.max(2, Math.round(cssWidth * limited)), h = Math.max(2, Math.round(cssHeight * limited));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    for (const t of [this.worldTarget, this.sceneTarget, this.gradeTarget]) t.setSize(w, h);
    const cw = Math.ceil(w * this.quality.cloudScale), ch = Math.ceil(h * this.quality.cloudScale);
    this.clouds.resize(cw, ch);
    this.composite.material.uniforms.uCloudTexel.value.set(1 / cw, 1 / ch);
    this.bloom.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    this.antialias.material.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.grade.material.uniforms.uAspect.value = w / h;
    for (const camera of [this.camera, this.nearCamera]) camera.aspect = w / h;
  }

  /** Points both cameras. `position` is in unwrapped world metres. */
  setView(position, quaternion, fov) {
    this.position.copy(position);
    for (const camera of [this.camera, this.nearCamera]) {
      camera.fov = camera.aspect < 1 ? Math.min(fov * 1.35, 95) : fov;
      camera.quaternion.copy(quaternion);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    shared.uCam.value.set(wrap(position.x), position.y, wrap(position.z));
    shared.uViewProjection.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    shared.uInverseViewProjection.value.copy(shared.uViewProjection.value).invert();
  }

  render() {
    const { renderer, bloom, down, up } = this;
    this.atmosphere.update(renderer);
    renderer.setRenderTarget(this.worldTarget);
    renderer.clear();
    renderer.render(this.world, this.camera);
    this.clouds.render(renderer, this.position);

    this.composite.material.uniforms.tClouds.value = this.clouds.texture;
    this.composite.material.uniforms.tRange.value = this.clouds.rangeTexture;
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear();
    this.composite.render(renderer, this.sceneTarget);
    renderer.render(this.near, this.nearCamera);
    this.fog.material.uniforms.uSubject.value = this.subject;
    this.fog.render(renderer, this.sceneTarget);

    let source = this.sceneTarget;
    bloom.forEach((t, i) => {
      down.material.uniforms.tInput.value = source.texture;
      down.material.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      down.material.uniforms.uFirst.value = i === 0 ? 1 : 0;
      down.render(renderer, t);
      source = t;
    });
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      up.material.uniforms.tInput.value = bloom[i].texture;
      up.material.uniforms.uTexel.value.set(1 / bloom[i].width, 1 / bloom[i].height);
      up.render(renderer, bloom[i - 1]);
    }
    this.grade.render(renderer, this.gradeTarget);
    this.antialias.render(renderer, null);
  }
}
