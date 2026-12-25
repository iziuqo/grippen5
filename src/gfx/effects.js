/** Everything made of gas and light: afterburner, vapour, trails, smoke, fire, tracers and race gates. */
import * as THREE from 'three';
import { shader } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP, HASH } from './glsl.js';
import { CG } from '../aircraft/geometry.js';

/** Premultiplied blending lets one material be fire (adds light) or smoke (hides what is behind). */
const BLEND = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

/** Effects live in the near scene, so they test themselves against the landscape's depth. */
const WORLD_DEPTH = `
uniform sampler2D tWorldDepth; uniform mat4 uInverseViewProjection;
float clearance(vec3 rel) {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(tWorldDepth, 0));
  float z = texture(tWorldDepth, uv).r; if (z >= 1.0) return 1e6;
  vec4 p = uInverseViewProjection * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0);
  return length(p.xyz / p.w) - length(rel);
}`;

const NOISE3 = `
uniform sampler3D tCloudNoise;
float puff(vec3 p) { return textureLod(tCloudNoise, p, 0.0).g; }`;

/** Ray-marched volume inside a unit-less box in aircraft space. */
const VOLUME_VERTEX = `
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec3 uEye; in vec3 position; out vec3 vLocal;
void main() { vLocal = position; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;

const RAY_BOX = `
uniform vec3 uEye; uniform vec3 uMin, uMax; in vec3 vLocal; out vec4 color;
vec2 rayBox(vec3 o, vec3 d) { vec3 a = (uMin - o) / d, b = (uMax - o) / d, lo = min(a, b), hi = max(a, b); return vec2(max(max(lo.x, lo.y), max(lo.z, 0.0)), min(hi.x, min(hi.y, hi.z))); }`;

const FLAME = `${NOISE3}${HASH}${RAY_BOX}
uniform float uBurner, uTime;
void main() {
  vec3 d = normalize(vLocal - uEye); vec2 t = rayBox(uEye, d); if (t.y <= t.x || uBurner < 0.01) discard;
  const int N = 34; float dt = (t.y - t.x) / float(N), s = t.x + dt * hash(gl_FragCoord.xy + uTime); vec3 sum = vec3(0.0);
  float len = mix(1.6, 5.6, uBurner);
  for (int i = 0; i < N; i++, s += dt) {
    vec3 p = uEye + d * s; float z = (p.z - uMin.z) / len; if (z > 1.0 || z < 0.0) continue;
    float r = length(p.xy - vec2(0.0, 0.02)), n = puff(vec3(p.xy * 0.35, p.z * 0.10 - uTime * 2.6));
    float cell = 0.92, k = fract(p.z / cell), pinch = 0.80 + 0.20 * cos(k * 6.283);
    float body = 0.375 * pinch * (1.0 - z * 0.62) + (n - 0.5) * 0.16 * z;
    float sheath = exp(-pow((r - body * 0.82) / (0.055 + 0.10 * z), 2.0)), core = smoothstep(body, 0.0, r);
    float diamond = exp(-pow((k - 0.5) / 0.13, 2.0)) * smoothstep(0.24 * (1.0 - z), 0.0, r) * (1.0 - z);
    float fade = (1.0 - z) * (1.0 - z);
    sum += (vec3(1.0, 0.36, 0.10) * sheath * 3.2 + vec3(0.42, 0.40, 1.0) * core * 2.2 + vec3(1.0, 0.78, 0.52) * diamond * 34.0) * fade * dt;
  }
  color = vec4(sum * uBurner * uBurner * 5.5, 0.0);
}`;

const VAPOUR = `${ATMOSPHERE}${SKY_LOOKUP}${NOISE3}${HASH}${RAY_BOX}
uniform vec3 uCam; uniform float uLoad, uShock, uTime, uSpeed, uLight;
/** Where the ray meets the wing or the fuselage. The volume surrounds the aircraft, so the depth buffer cannot tell. */
float solid(vec3 o, vec3 d) {
  float hit = 1e6, t = (0.12 - o.y) / d.y; vec3 p = o + d * t; float x = abs(p.x);
  if (t > 0.0 && x > 0.8 && x < 4.1 && p.z > -0.5 + (x - 1.2) * 1.42 && p.z < 5.0) hit = t;
  float a = dot(d.xy, d.xy), b = dot(o.xy - vec2(0.0, 0.1), d.xy), c = dot(o.xy - vec2(0.0, 0.1), o.xy - vec2(0.0, 0.1)) - 0.72, q = b * b - a * c;
  if (q > 0.0) { t = (-b - sqrt(q)) / a; float z = o.z + d.z * t; if (t > 0.0 && z > -5.0 && z < 6.0) hit = min(hit, t); }
  return hit;
}
void main() {
  if (uLoad + uShock < 0.01) discard;
  vec3 d = normalize(vLocal - uEye); vec2 t = rayBox(uEye, d); t.y = min(t.y, solid(uEye, d)); if (t.y <= t.x) discard;
  const int N = 30; float dt = (t.y - t.x) / float(N), s = t.x + dt * hash(gl_FragCoord.xy + uTime), T = 1.0;
  for (int i = 0; i < N; i++, s += dt) {
    vec3 p = uEye + d * s; float x = abs(p.x), flow = uTime * uSpeed;
    float n = puff(vec3(p.x * 0.17, p.y * 0.3, p.z * 0.09 - flow * 0.09)) * 0.65 + puff(vec3(p.x * 0.5, p.y * 0.7, p.z * 0.22 - flow * 0.22)) * 0.35;
    float edge = -0.5 + (x - 1.2) * 1.42, back = p.z - edge;                       /* distance behind the leading edge */
    float sheet = smoothstep(0.0, 0.5, back) * smoothstep(5.6, 2.0, p.z) * smoothstep(4.3, 3.2, x) * smoothstep(0.8, 1.3, x);
    sheet *= exp(-pow((p.y - 0.30 - back * 0.05) / (0.10 + back * 0.07), 2.0));
    vec2 v = vec2(x - 1.55 - max(p.z + 1.0, 0.0) * 0.16, p.y - 0.62 - max(p.z + 1.0, 0.0) * 0.03);
    float vortex = exp(-dot(v, v) / (0.03 + 0.02 * max(p.z + 2.0, 0.0))) * smoothstep(-1.8, 0.4, p.z) * smoothstep(7.0, 3.0, p.z) * 1.5;
    float r = length(p.xy - vec2(0.0, 0.1)), cone = 1.2 + smoothstep(-2.4, 2.6, p.z) * 2.3;
    float disc = exp(-pow((r - cone) / 0.36, 2.0)) * smoothstep(-2.2, 0.6, p.z) * smoothstep(3.0, 2.3, p.z);
    float rho = (sheet * 1.5 + vortex * 2.4) * uLoad * smoothstep(0.22, 0.6, n + uLoad * 0.12) + disc * uShock * 0.7 * smoothstep(0.2, 0.6, n);
    T *= exp(-rho * dt);
  }
  float a = 1.0 - T, c = dot(d, uSun);
  vec3 light = skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI * 0.9 + sunLight(uCam.y) * uLight * (0.10 + 0.35 * pow(max(c, 0.0), 6.0));
  color = vec4(light * a, a) * 0.92;
}`;

/** A camera-facing ribbon through recent positions: wingtip vortices and missile smoke. */
export class Ribbon {
  constructor(scene, { points = 160, width, life, material }) {
    Object.assign(this, { points, width, life, count: 0, trail: [] });
    this.geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(points * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.data = new THREE.BufferAttribute(new Float32Array(points * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position); this.geometry.setAttribute('data', this.data);
    const index = [];
    for (let i = 0; i < points - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    this.geometry.setIndex(index);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3(); this.side = new THREE.Vector3();
  }

  clear() { this.trail.length = 0; }

  /** Adds a point. `strength` 0 leaves a gap, so vapour can start and stop. */
  push(position, strength, time) {
    const point = { x: position.x, y: position.y, z: position.z, strength, time };
    if (this.trail.length > 1 && time - this.trail[1].time < 1 / 70) this.trail[0] = point;   /* fast displays must not eat the pool */
    else this.trail.unshift(point);
    if (this.trail.length > this.points) this.trail.length = this.points;
  }

  /** Moves the newest point with its emitter between pushes. */
  update(origin, time) {
    const { trail, a, b, side } = this;
    while (trail.length && time - trail.at(-1).time > this.life) trail.pop();
    trail.forEach((p, i) => {
      const next = trail[Math.min(i + 1, trail.length - 1)], prev = trail[Math.max(i - 1, 0)], age = (time - p.time) / this.life;
      a.set(p.x - origin.x, p.y - origin.y, p.z - origin.z); b.set(prev.x - next.x, prev.y - next.y, prev.z - next.z);
      side.crossVectors(a, b).normalize().multiplyScalar(this.width(age));
      this.position.setXYZ(i * 2, a.x + side.x, a.y + side.y, a.z + side.z);
      this.position.setXYZ(i * 2 + 1, a.x - side.x, a.y - side.y, a.z - side.z);
      this.data.setXYZ(i * 2, 1, age, p.strength); this.data.setXYZ(i * 2 + 1, -1, age, p.strength);
    });
    this.position.needsUpdate = this.data.needsUpdate = true;
    this.geometry.setDrawRange(0, Math.max(0, trail.length - 1) * 6);
  }
}

const RIBBON_VERTEX = `uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec3 data; out vec3 vData; out vec3 vRel;
void main() { vData = data; vRel = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;

const RIBBON = `${ATMOSPHERE}${SKY_LOOKUP}${WORLD_DEPTH}${NOISE3}
uniform vec3 uCam; uniform float uDensity, uRough; in vec3 vData; in vec3 vRel; out vec4 color;
void main() {
  float across = 1.0 - vData.x * vData.x, n = puff((vRel + uCam) * 0.013);
  float a = across * across * vData.z * uDensity * pow(1.0 - vData.y, 1.5) * mix(1.0, smoothstep(0.15, 0.75, n + across * 0.35), uRough);
  a *= smoothstep(0.0, 6.0, clearance(vRel)) * smoothstep(1.0, 9.0, length(vRel));
  vec3 light = skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI + sunLight(uCam.y) * 0.17;
  color = vec4(light * a, a);
}`;

const PARTICLE_VERTEX = `uniform mat4 viewMatrix, projectionMatrix; in vec2 position; in vec4 place; in vec4 look; out vec2 vUv; out vec4 vLook; out vec3 vRel;
void main() {
  vUv = position; vLook = look; float a = look.w * 6.283; mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec4 v = viewMatrix * vec4(place.xyz, 1.0); v.xy += r * position * place.w; vRel = place.xyz; gl_Position = projectionMatrix * v;
}`;

/** look = kind (0 smoke, 1 fire, 2 spark or flare), age, opacity, random */
const PARTICLE = `${ATMOSPHERE}${SKY_LOOKUP}${WORLD_DEPTH}${NOISE3}
uniform vec3 uCam; in vec2 vUv; in vec4 vLook; in vec3 vRel; out vec4 color;
void main() {
  float r = length(vUv); if (r > 1.0) discard;
  float n = puff(vec3(vUv * 0.22 + vLook.w * 7.0, vLook.y * 0.16 + vLook.w)), soft = smoothstep(0.0, 8.0, clearance(vRel));
  if (vLook.x > 1.5) { float g = exp(-r * r * 9.0) + 0.6 * exp(-r * r * 90.0); color = vec4(vec3(1.0, 0.66, 0.34) * g * vLook.z * 60.0 * soft * smoothstep(1.0, 0.85, r), 0.0); return; }
  float a = smoothstep(1.0, 0.25, r + (0.62 - n) * 1.1) * vLook.z * soft;
  vec3 light = skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI + sunLight(uCam.y) * 0.13;
  vec3 smoke = light * mix(0.16, 0.5, saturate(vLook.y * 0.6 + n * 0.3));
  vec3 fire = mix(vec3(2.6, 0.42, 0.05), vec3(9.0, 4.2, 1.1), saturate(n * 2.4 - 0.55 - vLook.y * 2.2)) * smoothstep(0.55, 0.0, vLook.y);
  color = vLook.x > 0.5 ? vec4((smoke * smoothstep(0.1, 0.5, vLook.y) + fire) * a, a * smoothstep(0.0, 0.25, vLook.y + 0.1)) : vec4(smoke * a, a);
}`;

const MAX_PARTICLES = 700;

/** Pool of soft billboards. */
export class Particles {
  constructor(scene, depth) {
    this.items = [];
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.place = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('place', this.place); g.setAttribute('look', this.look); g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, shader({ ...BLEND, vertex: PARTICLE_VERTEX, fragment: PARTICLE, uniforms: uniforms(LIT, { tWorldDepth: depth }) }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  /** @param {{kind: number, position: THREE.Vector3, velocity?: THREE.Vector3, size: number, grow?: number, life: number, opacity?: number, drag?: number, fall?: number}} item */
  emit(item) {
    if (this.items.length >= MAX_PARTICLES) this.items.shift();
    this.items.push({ grow: 0, opacity: 1, drag: 0.6, fall: 0, ...item, position: item.position.clone(), velocity: item.velocity?.clone() ?? new THREE.Vector3(), age: 0, seed: Math.random() });
  }

  explode(position, scale = 1) {
    const v = new THREE.Vector3();
    for (let i = 0; i < 26; i++) this.emit({ kind: 1, position, velocity: v.randomDirection().multiplyScalar((10 + Math.random() * 38) * scale), size: 5 * scale, grow: 15 * scale, life: 1.6 + Math.random() * 2.2, drag: 2.2, fall: -3 });
    for (let i = 0; i < 24; i++) this.emit({ kind: 2, position, velocity: v.randomDirection().multiplyScalar((60 + Math.random() * 140) * scale), size: 0.8 * Math.sqrt(scale), life: 0.8 + Math.random(), drag: 0.9, fall: 22 });
    this.emit({ kind: 2, position, size: 60 * scale, life: 0.18, opacity: 0.6 });
  }

  update(dt, origin) {
    this.items = this.items.filter((p) => (p.age += dt) < p.life);
    this.items.forEach((p, i) => {
      p.velocity.multiplyScalar(Math.exp(-p.drag * dt)); p.velocity.y -= p.fall * dt; p.position.addScaledVector(p.velocity, dt);
      const age = p.age / p.life;
      this.place.setXYZW(i, p.position.x - origin.x, p.position.y - origin.y, p.position.z - origin.z, p.size + p.grow * Math.sqrt(age));
      this.look.setXYZW(i, p.kind, age, p.opacity * (1 - age) ** (p.kind === 2 ? 1 : 1.4), p.seed);
    });
    this.place.needsUpdate = this.look.needsUpdate = true;
    this.geometry.instanceCount = this.items.length;
  }
}

const LIT = ['uSun', 'uHaze', 'uCam', 'uTime', 'tTransmittance', 'tSky', 'tIrradiance', 'tCloudNoise', 'uInverseViewProjection'];

const LINE = `${WORLD_DEPTH}uniform vec3 uColor; uniform float uOpacity; in vec3 vRel; in vec2 vEdge; out vec4 color;
void main() { float e = saturate(1.0 - abs(vEdge.x)); color = vec4(uColor * uOpacity * (smoothstep(0.0, 0.5, e) * 0.5 + pow(e, 6.0) * 2.0) * smoothstep(0.0, 4.0, clearance(vRel)) * smoothstep(0.0, 0.03, vEdge.y) * smoothstep(1.0, 0.97, vEdge.y), 0.0); }`;
const LINE_VERTEX = `uniform mat4 modelMatrix, viewMatrix, projectionMatrix; in vec3 position; in vec2 uv; out vec3 vRel; out vec2 vEdge;
void main() { vec4 p = modelMatrix * vec4(position, 1.0); vRel = p.xyz; vEdge = vec2(uv.x * 2.0 - 1.0, uv.y); gl_Position = projectionMatrix * viewMatrix * p; }`;

/** Builds every effect and keeps the aircraft's own ones up to date. */
export class Effects {
  constructor(pipeline) {
    this.scene = pipeline.near;
    this.depth = { value: pipeline.worldTarget.depthTexture };
    this.particles = new Particles(this.scene, this.depth);
    this.aircraft = new THREE.Group();
    this.eye = { value: new THREE.Vector3() };
    this.light = { value: 1 };
    const volume = (fragment, min, max, names, local, ownOcclusion = false) => {
      const size = new THREE.Vector3().subVectors(max, min), g = new THREE.BoxGeometry(size.x, size.y, size.z).translate(...min.clone().addScaledVector(size, 0.5));
      const material = shader({ ...BLEND, side: THREE.BackSide, depthTest: !ownOcclusion, vertex: VOLUME_VERTEX, fragment, uniforms: uniforms(names, { uEye: this.eye, uMin: { value: min }, uMax: { value: max }, ...local }) });
      const mesh = new THREE.Mesh(g, material); mesh.renderOrder = 2; this.aircraft.add(mesh); return material.uniforms;
    };
    this.flame = volume(FLAME, new THREE.Vector3(-0.62, -0.6, 15.1 - CG), new THREE.Vector3(0.62, 0.64, 21 - CG), ['uTime', 'tCloudNoise'], { uBurner: { value: 0 } });
    this.vapour = volume(VAPOUR, new THREE.Vector3(-4.8, -4.2, -2.6), new THREE.Vector3(4.8, 4.8, 7), LIT, { uLoad: { value: 0 }, uShock: { value: 0 }, uSpeed: { value: 0 }, uLight: this.light }, true);
    this.ribbonMaterial = (density, rough) => shader({ ...BLEND, side: THREE.DoubleSide, vertex: RIBBON_VERTEX, fragment: RIBBON, uniforms: uniforms(LIT, { tWorldDepth: this.depth, uDensity: { value: density }, uRough: { value: rough } }) });
    const tip = this.ribbonMaterial(0.75, 0.25);
    this.tips = [4.2, -4.2].map((x) => ({ local: new THREE.Vector3(x, 0.1, 13.3 - CG), ribbon: new Ribbon(this.scene, { points: 110, life: 1.5, width: (age) => 0.05 + age * 0.55, material: tip }) }));
    this.temp = new THREE.Vector3();
  }

  setDepth(texture) { this.depth.value = texture; }

  smokeTrail() { return new Ribbon(this.scene, { points: 150, life: 7, width: (age) => 0.5 + Math.sqrt(age) * 5.5, material: this.smoke ??= this.ribbonMaterial(0.9, 1) }); }

  /** A glowing bar or ring that depth-tests against the landscape. */
  lineMaterial(color, opacity = 1) {
    return shader({ ...BLEND, side: THREE.DoubleSide, vertex: LINE_VERTEX, fragment: LINE,
      uniforms: uniforms(['uInverseViewProjection'], { tWorldDepth: this.depth, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } }) });
  }

  clear() { this.tips.forEach(({ ribbon }) => ribbon.clear()); this.particles.items.length = 0; }

  /** @param {number} sunlit how much sun reaches the aircraft, 0 to 1 */
  update(dt, time, flight, camera, sunlit) {
    const { aircraft, temp, flame, vapour } = this;
    aircraft.position.subVectors(flight.position, camera); aircraft.quaternion.copy(flight.quaternion);
    this.eye.value.copy(aircraft.position).negate().applyQuaternion(aircraft.quaternion.clone().invert());
    this.light.value = sunlit;
    flame.uBurner.value = flight.burner;
    const humid = THREE.MathUtils.smoothstep(7000 - flight.position.y, 0, 5500), dense = THREE.MathUtils.smoothstep(flight.indicated, 90, 170);
    vapour.uLoad.value = THREE.MathUtils.smoothstep(Math.abs(flight.load), 4.2, 8.2) * humid * dense;
    vapour.uShock.value = Math.exp(-(((flight.mach - 1.0) / 0.028) ** 2)) * humid;
    vapour.uSpeed.value = Math.min(flight.speed, 260) * 0.25;
    const strength = THREE.MathUtils.smoothstep(Math.abs(flight.load), 3, 6.5) * humid;
    for (const { local, ribbon } of this.tips) {
      ribbon.push(temp.copy(local).applyQuaternion(flight.quaternion).add(flight.position), strength, time);
      ribbon.update(camera, time);
    }
    this.particles.update(dt, camera);
  }
}
