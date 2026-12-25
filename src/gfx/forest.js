/** Conifers around the camera. Everything happens on the GPU: the CPU only says which chunks are in view. */
import * as THREE from 'three';
import { shader } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP, LAND, CLOUDS, HASH } from './glsl.js';
import { SHADED } from './terrain.js';

const CELL = 12.8;                    // one possible tree per cell; divides the world size exactly
const SIDE = 16;                      // cells along one side of a chunk
const CHUNK = CELL * SIDE;
const MAX_CHUNKS = 200;

const VERTEX = `${ATMOSPHERE}${SKY_LOOKUP}${LAND}${CLOUDS}${HASH}
uniform vec3 uCam; uniform mat4 uViewProjection; uniform vec4 uChunks[${MAX_CHUNKS}]; uniform float uRange;
in vec3 position; in vec3 normal; out vec3 vColor;
void main() {
  vec4 chunk = uChunks[gl_InstanceID / ${SIDE * SIDE}];
  vec2 cell = vec2(gl_InstanceID % ${SIDE}, (gl_InstanceID / ${SIDE}) % ${SIDE}), id = chunk.zw * ${SIDE}.0 + cell;
  float a = hash(id), b = hash(id + 71.3), c = hash(id + 191.7);
  vec2 rel = chunk.xy + (cell + 0.15 + 0.7 * vec2(a, b)) * ${CELL}, xz = rel + uCam.xz;
  float h = heightAt(xz); vec2 f = textureLod(tSurface, xz / WORLD_SIZE, 0.0).xy * 2.0 - 1.0;
  float up = sqrt(max(1.0 - dot(f, f), 0.0)), dist = length(rel);
  float grow = step(c, forestMask(xz, h, up) * 1.05) * smoothstep(uRange, uRange * 0.72, dist);
  if (grow < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float bumps = (textureLod(tNoise, xz / 1280.0, 0.0).r - 0.5) * 46.0 + (textureLod(tNoise, xz / 320.0, 0.0).r - 0.5) * 13.0;
  h += bumps * smoothstep(15.0, 260.0, h);
  float tall = mix(9.0, 21.0, c * 0.6 + b * 0.4) * grow, turn = a * 6.283;
  vec3 p = position * vec3(tall * mix(0.17, 0.24, b), tall, tall * mix(0.17, 0.24, b));
  mat2 r = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)); p.xz = r * p.xz;
  vec3 n = normalize(vec3(r * normal.xz, normal.y + 0.25).xzy), world = vec3(xz.x, h, xz.y);
  vec3 albedo = mix(vec3(0.014, 0.024, 0.010), vec3(0.040, 0.052, 0.018), a) * mix(0.35, 1.25, position.y);
  albedo = mix(albedo, vec3(0.095, 0.070, 0.020), step(0.93, b) * 0.8);
  vec3 sun = sunLight(max(h, 0.0)) * terrainSun(xz, h + 10.0) * cloudSun(world);
  float wrapped = saturate((dot(n, uSun) + 0.25) / 1.25);
  vColor = albedo / PI * (sun * wrapped * mix(0.4, 1.0, position.y) + skyIrradiance(n) * mix(0.25, 0.9, position.y));
  gl_Position = uViewProjection * vec4(rel.x + p.x, h - 0.8 + p.y - uCam.y - curvature(rel), rel.y + p.z, 1.0);
}`;

export class Forest {
  constructor(chunks) {
    this.reach = Math.max(1, Math.floor(chunks / 2));
    this.chunks = Array.from({ length: MAX_CHUNKS }, () => new THREE.Vector4());
    const range = (this.reach - 0.2) * CHUNK;
    this.geometry = conifer();
    this.mesh = new THREE.Mesh(this.geometry, shader({
      vertex: VERTEX, fragment: 'in vec3 vColor; out vec4 color; void main() { color = vec4(vColor, 1.0); }', side: THREE.DoubleSide,
      uniforms: uniforms([...SHADED, 'uViewProjection'], { uChunks: { value: this.chunks }, uRange: { value: range } }),
    }));
    this.mesh.frustumCulled = false;
    this.range = range;
    this.box = new THREE.Box3();
    this.frustum = new THREE.Frustum();
  }

  update(position, heightfield) {
    const height = position.y - heightfield.surface(position.x, position.z);
    this.mesh.visible = height < this.range * 1.2;
    if (!this.mesh.visible) return;
    this.frustum.setFromProjectionMatrix(shared.uViewProjection.value);
    const cx = Math.floor(position.x / CHUNK), cz = Math.floor(position.z / CHUNK), { min, max } = this.box, period = 400;
    let count = 0;
    for (let z = -this.reach; z <= this.reach; z++) for (let x = -this.reach; x <= this.reach; x++) {
      const ox = (cx + x) * CHUNK - position.x, oz = (cz + z) * CHUNK - position.z;
      if (Math.hypot(ox + CHUNK / 2, oz + CHUNK / 2) > this.range + CHUNK || count === MAX_CHUNKS) continue;
      const ground = heightfield.surface(position.x + ox + CHUNK / 2, position.z + oz + CHUNK / 2);
      if (ground === 0 && heightfield.height(position.x + ox + CHUNK / 2, position.z + oz + CHUNK / 2) < -40) continue;
      min.set(ox, ground - position.y - 140, oz); max.set(ox + CHUNK, ground - position.y + 160, oz + CHUNK);
      if (!this.frustum.intersectsBox(this.box)) continue;
      this.chunks[count++].set(ox, oz, (((cx + x) % period) + period) % period, (((cz + z) % period) + period) % period);
    }
    this.geometry.instanceCount = count * SIDE * SIDE;
    this.mesh.visible = count > 0;
  }
}

/** Four stacked, slightly ragged cones: 1 m tall, 1 m in radius, scaled per tree. */
function conifer() {
  const positions = [], normals = [], sides = 7;
  [[0.06, 0.46, 1], [0.27, 0.66, 0.78], [0.48, 0.84, 0.54], [0.68, 1, 0.32]].forEach(([low, high, radius], tier) => {
    for (let i = 0; i < sides; i++) {
      const a = ((i + tier * 0.5) / sides) * 6.2832, b = ((i + 1 + tier * 0.5) / sides) * 6.2832, m = (a + b) / 2, jag = 1 - 0.22 * ((i * 7 + tier * 3) % 3) / 2;
      positions.push(Math.cos(a) * radius * jag, low, Math.sin(a) * radius * jag, 0, high, 0, Math.cos(b) * radius, low + 0.03, Math.sin(b) * radius);
      for (const t of [a, m, b]) normals.push(Math.cos(t) * 0.9, 0.42, Math.sin(t) * 0.9);
    }
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}
