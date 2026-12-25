/** Land and sea: one continuous-LOD mesh whose fragment shader decides which of the two it is. */
import * as THREE from 'three';
import { FullscreenPass, shader, target } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP, LAND, CLOUDS, HASH } from './glsl.js';
import { WORLD } from '../config.js';

const GRID = 32;                      // quads along one side of a patch
const LEAF = 320;                     // metres covered by the finest patch
const LEVELS = 8;
const LEAF_RANGE = 950;               // the finest patches reach this far; each level doubles it
const VIEW_RANGE = 95000;
const MAX_PATCHES = 1024;

export const SHADED = ['uCam', 'uSun', 'uHaze', 'uTime', 'uCloud', 'tTransmittance', 'tSky', 'tIrradiance',
  'tHeight', 'tSurface', 'tSediment', 'tShadow', 'tNoise', 'tCloudNoise'];

/** Ray-marches the height map once per sun position and stores the height of the shadow volume. */
const SHADOW = `
uniform vec3 uSun; uniform sampler2D tHeight; in vec2 vUv; out vec4 color;
void main() {
  float flat_ = max(length(uSun.xz), 1e-3), rise = uSun.y / flat_, top = -1000.0, t = 45.0;
  for (int i = 0; i < 110; i++) {
    top = max(top, textureLod(tHeight, vUv + uSun.xz / flat_ * t / ${WORLD.size}.0, 0.0).r - t * rise);
    t *= 1.063; if (t * rise > 2400.0) break;
  }
  color = vec4(top);
}`;

const VERTEX = `${LAND}
uniform vec3 uCam; uniform mat4 uViewProjection;
in vec2 position; in vec4 patch_;     // offset from the camera, size, range
out vec3 vRel; out vec2 vWorld;
float ground(vec2 xz) {
  float h = heightAt(xz);
  float bumps = (textureLod(tNoise, xz / 1280.0, 0.0).r - 0.5) * 46.0 + (textureLod(tNoise, xz / 320.0, 0.0).r - 0.5) * 13.0;
  return max(h + bumps * smoothstep(15.0, 260.0, h), 0.0);
}
void main() {
  vec2 rel = patch_.xy + position * patch_.z;
  float far = length(vec3(rel.x, ground(rel + uCam.xz) - uCam.y, rel.y));
  float morph = smoothstep(0.62, 0.92, far / patch_.w);
  rel -= fract(position * ${GRID / 2}.0) * ${2 / GRID} * patch_.z * morph;
  vWorld = rel + uCam.xz;
  vRel = vec3(rel.x, ground(vWorld) - uCam.y - curvature(rel), rel.y);
  gl_Position = uViewProjection * vec4(vRel, 1.0);
}`;

const FRAGMENT = `${ATMOSPHERE}${SKY_LOOKUP}${LAND}${CLOUDS}${HASH}
uniform vec3 uCam; uniform float uTime;
in vec3 vRel; in vec2 vWorld; out vec4 color;

/** Noise projected from above on flats and from the side on cliffs. xy = value, bump = surface tilt. */
vec2 detail(vec3 p, vec3 n, float scale, inout vec3 bump, float strength) {
  vec4 top = texture(tNoise, p.xz / scale);
  bool alongX = abs(n.x) > abs(n.z);
  vec4 side = texture(tNoise, (alongX ? p.zy : p.xy) / scale);
  float w = smoothstep(0.75, 0.55, n.y);
  vec2 s = (side.ba - 0.5) * strength, t = (top.ba - 0.5) * strength;
  bump -= mix(vec3(t.x, 0.0, t.y), alongX ? vec3(0.0, s.y, s.x) : vec3(s.x, s.y, 0.0), w);
  return mix(top.rg, side.rg, w);
}

vec3 land(vec3 p, float h, vec3 V, float dist) {
  vec4 surface = texture(tSurface, p.xz / WORLD_SIZE);
  vec2 flat_ = surface.xy * 2.0 - 1.0;
  vec3 N = vec3(flat_.x, sqrt(max(1.0 - dot(flat_, flat_), 0.02)), flat_.y), bump = vec3(0.0);
  float ao = surface.z, flow = surface.w, sediment = texture(tSediment, p.xz / WORLD_SIZE).r;
  float steep = smoothstep(0.86, 0.6, N.y);
  vec2 d0 = detail(p, N, 1280.0, bump, 1.1), d1 = detail(p, N, 320.0, bump, 0.95), d2 = detail(p, N, 80.0, bump, 0.8), d3 = detail(p, N, 10.0, bump, 0.55);
  float rough = d0.x * 0.4 + d1.x * 0.3 + d2.x * 0.2 + d3.x * 0.1;

  /* Rock: banded gneiss, weathered darker where water runs. */
  float strata = texture(tNoise, vec2(p.y / 260.0 + d0.x * 0.7, p.x / 9000.0)).r;
  vec3 rock = mix(vec3(0.105, 0.098, 0.092), vec3(0.27, 0.25, 0.225), smoothstep(0.3, 0.7, strata * 0.5 + rough * 0.5));
  rock *= mix(1.0, 0.55, smoothstep(0.45, 0.85, flow) * steep) * mix(0.72, 1.12, d2.y);
  rock = mix(rock, vec3(0.13, 0.115, 0.06), smoothstep(0.55, 0.75, d1.y) * 0.4 * smoothstep(1400.0, 500.0, h));
  vec3 scree = mix(vec3(0.17, 0.16, 0.148), vec3(0.24, 0.225, 0.205), d3.x);
  vec3 albedo = mix(rock, scree, smoothstep(0.25, 0.8, sediment) * (1.0 - steep) * 0.8);

  /* Heath and grass on everything gentle below the snow. */
  float grass = smoothstep(0.62, 0.8, N.y + (rough - 0.5) * 0.35) * smoothstep(1150.0, 650.0, h + (d0.x - 0.5) * 500.0);
  vec3 heath = mix(vec3(0.052, 0.062, 0.02), vec3(0.115, 0.082, 0.03), smoothstep(0.35, 0.65, d0.x + (h - 350.0) / 1800.0));
  albedo = mix(albedo, heath * mix(0.65, 1.25, d3.x) * mix(0.8, 1.2, d1.y), grass * 0.92);

  /* Conifers. Canopy gaps read as dark speckle until real trees take over close by. */
  float forest = forestMask(p.xz, h, N.y), canopy = texture(tNoise, p.xz / 160.0).g;
  albedo = mix(albedo, mix(vec3(0.007, 0.012, 0.006), vec3(0.026, 0.038, 0.014), canopy * 0.8 + d1.x * 0.3), forest * 0.95);
  bump += forest * vec3(texture(tNoise, p.xz / 200.0).b - 0.5, 0.0, texture(tNoise, p.xz / 200.0).a - 0.5) * 1.2;

  /* Tidal band: wet, dark and bare. */
  float tide = smoothstep(7.0, 1.0, h + (d2.x - 0.5) * 5.0);
  albedo = mix(albedo, mix(vec3(0.045, 0.043, 0.036), vec3(0.16, 0.15, 0.125), smoothstep(0.55, 0.7, d3.y) * smoothstep(0.8, 0.95, N.y)), tide);

  /* Snow settles on shelves and gullies, and lingers away from the sun. */
  float line = 780.0 + (d0.x - 0.5) * 700.0 + (d1.x - 0.5) * 260.0 - (0.5 - dot(N.xz, uSun.xz)) * 130.0 - flow * 160.0;
  float snow = smoothstep(line, line + 220.0, h) * smoothstep(0.44, 0.62, N.y + (rough - 0.5) * 0.55 + (h - 1000.0) / 9000.0);
  albedo = mix(albedo, vec3(0.80, 0.83, 0.87), snow);
  N = normalize(N + bump * mix(1.0, 0.28, snow) * mix(0.55, 1.15, steep));

  vec3 sun = sunLight(max(p.y, 0.0)) * terrainSun(p.xz, p.y) * cloudSun(p);
  float lambert = max(dot(N, uSun), 0.0);
  if (snow > 0.0) lambert = mix(lambert, saturate((dot(N, uSun) + 0.18) / 1.18), snow * 0.6);
  vec3 light = sun * lambert + skyIrradiance(N) * ao * ao * mix(1.0, 0.7, forest);
  light += sun * vec3(0.09, 0.085, 0.075) * (1.0 - N.y) * ao;               /* light bounced off the valley */
  vec3 H = normalize(V + uSun);
  float gloss = tide * 0.5 + snow * 0.12;
  return albedo / PI * light + sun * gloss * pow(max(dot(N, H), 0.0), mix(60.0, 24.0, snow)) * 0.12;
}

/** Follows a reflected ray over the height map so that mountains mirror in the fjords. */
vec3 reflection(vec3 p, vec3 R, float roughness) {
  vec3 above = sky(normalize(vec3(R.x, max(R.y, 0.0) + roughness * 0.22, R.z)), uCam.y);
  float cover = cloudCover(p.xz + R.xz / max(R.y, 0.05) * uCloud.y);
  above = mix(above, skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI * 1.5 + sunLight(uCloud.y) * 0.03, smoothstep(0.1, 0.6, cover) * smoothstep(0.03, 0.2, R.y) * 0.75);
  float t = 30.0, before = 30.0;
  for (int i = 0; i < 22; i++) {
    vec3 q = p + R * t;
    if (q.y > 2200.0) break;
    if (textureLod(tHeight, q.xz / WORLD_SIZE, 0.0).r > q.y) {
      float a = before, b = t;
      for (int k = 0; k < 4; k++) { float m = (a + b) * 0.5; vec3 s = p + R * m; if (textureLod(tHeight, s.xz / WORLD_SIZE, 0.0).r > s.y) b = m; else a = m; }
      q = p + R * b; vec2 f = textureLod(tSurface, q.xz / WORLD_SIZE, 1.0).xy * 2.0 - 1.0;
      vec3 N = vec3(f.x, sqrt(max(1.0 - dot(f, f), 0.02)), f.y);
      vec3 albedo = mix(vec3(0.13, 0.125, 0.115), vec3(0.022, 0.03, 0.013), forestMask(q.xz, q.y, N.y));
      albedo = mix(albedo, vec3(0.75), smoothstep(800.0, 1150.0, q.y) * smoothstep(0.45, 0.65, N.y));
      vec3 lit = albedo / PI * (sunLight(q.y) * terrainSun(q.xz, q.y) * max(dot(N, uSun), 0.0) + skyIrradiance(N));
      return mix(above, lit, exp(-b / 24000.0) * smoothstep(0.55, 0.1, roughness));
    }
    before = t; t *= 1.34;
  }
  return above;
}

vec3 water(vec3 p, float depth, vec3 V, float dist) {
  float wind = texture(tNoise, p.xz / 8192.0 + uTime * 0.0006).r * 0.6 + texture(tNoise, p.xz / 1638.4 - uTime * 0.002).r * 0.4;
  float open = smoothstep(4.0, 160.0, depth), gust = mix(0.25, 1.0, smoothstep(0.36, 0.64, wind)) * mix(0.45, 1.0, open);
  vec2 s = vec2(0.0), drift = vec2(0.8, 0.45) * uTime;
  s += (texture(tNoise, (p.xz + drift * 7.0) / 512.0).ba - 0.5) * 0.24;
  s += (texture(tNoise, (p.zx - drift.yx * 4.0) / 163.84 + 0.31).ab - 0.5) * 0.30;
  s += (texture(tNoise, (p.xz + drift.yx * 2.2) / 40.96 + 0.77).ba - 0.5) * 0.30;
  s += (texture(tNoise, (p.zx - drift * 1.3) / 10.24).ab - 0.5) * 0.24;
  s *= gust;
  vec3 N = normalize(vec3(-s.x, 1.0, -s.y));
  float ndv = max(dot(N, V), 0.02), roughness = mix(0.09, 0.32, smoothstep(200.0, 14000.0, dist)) * mix(0.55, 1.0, gust);
  vec3 Ns = normalize(mix(N, vec3(0.0, 1.0, 0.0), max(smoothstep(150.0, 5000.0, dist) * 0.85, 0.96 - 1.1 * V.y))), R = reflect(-V, Ns); R.y = abs(R.y);
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(Ns, V), 0.0), 5.0) * mix(1.0, 0.62, smoothstep(0.1, 0.32, roughness));

  float sunlit = terrainSun(p.xz, 2.0) * cloudSun(p);
  vec3 sun = sunLight(1.0) * sunlit, ambient = skyIrradiance(vec3(0.0, 1.0, 0.0));
  vec3 deep = vec3(0.0035, 0.0125, 0.0155), shoal = vec3(0.03, 0.075, 0.066);
  vec3 body = mix(shoal, deep, 1.0 - exp(-depth / 9.0)) * (ambient + sun * max(uSun.y, 0.0)) / PI * 1.6;

  vec3 H = normalize(V + uSun); float a = roughness * roughness + 0.002, nh = max(dot(N, H), 0.0);
  float k = nh * nh * (a - 1.0) + 1.0, D = a / (PI * k * k);
  float glint = D * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * 0.25 / max(ndv, 0.12) * smoothstep(0.0, 0.06, uSun.y);
  vec3 result = mix(body, reflection(p, R, roughness), F) + sun * min(glint, 60.0);

  /* Surf at the shoreline and a few whitecaps where it blows. */
  float lace = texture(tNoise, p.xz / 40.0 + uTime * 0.004).g * 0.6 + texture(tNoise, p.xz / 9.0 - uTime * 0.01).g * 0.4;
  float surf = smoothstep(3.4, 1.2, depth + sin(uTime * 0.7 + wind * 40.0) * 0.5) * smoothstep(0.35, 0.62, lace);
  float crest = texture(tNoise, (p.xz + drift * 3.0) / vec2(96.0, 60.0)).g * 0.5 + texture(tNoise, (p.xz + drift * 2.0) / vec2(27.0, 17.0)).g * 0.5;
  float caps = smoothstep(0.71, 0.80, crest) * smoothstep(0.50, 0.66, wind) * open * smoothstep(3500.0, 500.0, dist) * 0.8;
  return mix(result, vec3(0.62) / PI * (sun * max(uSun.y, 0.05) + ambient), saturate(surf * 0.8 + caps * 0.5));
}

void main() {
  float dist = length(vRel); vec3 V = -vRel / dist;
  vec3 p = vec3(vWorld.x, vRel.y + uCam.y + curvature(vRel.xz), vWorld.y);
  float h = heightAt(vWorld);
  color = vec4(h > 0.0 ? land(p, h, V, dist) : water(p, -h, V, dist), 1.0);
}`;

export class Terrain {
  constructor(heightfield) {
    this.heightfield = heightfield;
    const { height, surface, sediment } = heightfield.textures;
    shared.tHeight.value = height;
    shared.tSurface.value = surface;
    shared.tSediment.value = sediment;

    this.shadowTarget = target(1024, 1024, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    this.shadowPass = new FullscreenPass({ fragment: SHADOW, uniforms: uniforms(['uSun', 'tHeight']) });
    shared.tShadow.value = this.shadowTarget.texture;

    this.patches = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry = patchGeometry();
    this.geometry.setAttribute('patch_', this.patches);
    this.mesh = new THREE.Mesh(this.geometry, shader({ vertex: VERTEX, fragment: FRAGMENT, uniforms: uniforms([...SHADED, 'uViewProjection']) }));
    this.mesh.frustumCulled = false;
    this.box = new THREE.Box3();
    this.frustum = new THREE.Frustum();
  }

  updateShadow(renderer) { this.shadowPass.render(renderer, this.shadowTarget); }

  /** Chooses the patches to draw. `position` is the unwrapped camera position. */
  update(position) {
    this.frustum.setFromProjectionMatrix(shared.uViewProjection.value);
    this.count = 0;
    const root = LEAF * 2 ** (LEVELS - 1), reach = Math.ceil(VIEW_RANGE / root);
    const cx = Math.floor(position.x / root), cz = Math.floor(position.z / root);
    for (let z = -reach; z <= reach; z++) for (let x = -reach; x <= reach; x++) this.visit(LEVELS - 1, cx + x, cz + z, position);
    this.patches.needsUpdate = true;
    this.geometry.instanceCount = this.count;
  }

  /** Draws a quadtree node, or its four children when the camera is close enough to need them. */
  visit(level, x, z, position) {
    const size = LEAF * 2 ** level, range = LEAF_RANGE * 2 ** level;
    const [low, high] = this.heightfield.bounds(level, x, z), { min, max } = this.box;
    min.set(x * size - position.x, Math.max(low, 0) - 60 - position.y, z * size - position.z);
    max.set(min.x + size, Math.max(high, 0) + 40 - position.y, min.z + size);
    const distance = Math.hypot(Math.max(min.x, -max.x, 0), Math.max(min.y, -max.y, 0), Math.max(min.z, -max.z, 0));
    if (distance > VIEW_RANGE) return;
    min.y -= (Math.max(-min.x, max.x) ** 2 + Math.max(-min.z, max.z) ** 2) / (2 * WORLD.earthRadius);
    if (!this.frustum.intersectsBox(this.box)) return;
    if (level > 0 && distance < range / 2) {
      for (let k = 0; k < 4; k++) this.visit(level - 1, x * 2 + (k & 1), z * 2 + (k >> 1), position);
    } else if (this.count < MAX_PATCHES) {
      this.patches.setXYZW(this.count++, x * size - position.x, z * size - position.z, size, range);
    }
  }
}

function patchGeometry() {
  const geometry = new THREE.InstancedBufferGeometry(), vertices = [], indices = [], row = GRID + 1;
  for (let z = 0; z <= GRID; z++) for (let x = 0; x <= GRID; x++) vertices.push(x / GRID, z / GRID);
  for (let z = 0; z < GRID; z++) for (let x = 0; x < GRID; x++) {
    const a = z * row + x;
    indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 2));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return geometry;
}
