/** The landscape as data: loads the baked maps, answers height queries and builds the GPU textures. */
import * as THREE from 'three';
import { WORLD } from '../config.js';

const { size, cells: N, heightMin, heightMax } = WORLD;
const MASK = N - 1;
const CELL = size / N;

/** Streams a file and reports bytes as they arrive. */
async function download(url, onBytes) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const chunks = [], reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    chunks.push(part.value);
    onBytes(part.value.length);
  }
  return new Blob(chunks, { type: 'image/webp' });
}

/** Decodes to raw RGBA without colour management, which would corrupt packed data. */
async function pixels(blob) {
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
}

function texture(data, width, format, type, mipmaps) {
  const map = new THREE.DataTexture(data, width, width, format, type);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  map.generateMipmaps = mipmaps;
  map.anisotropy = mipmaps ? 8 : 1;
  map.needsUpdate = true;
  return map;
}

export class Heightfield {
  static async load(base, onBytes) {
    const [height, masks] = await Promise.all(['height.webp', 'masks.webp'].map((name) => download(base + name, onBytes).then(pixels)));
    return new Heightfield(height, masks);
  }

  constructor(height, masks) {
    this.heights = new Float32Array(N * N);
    const scale = (heightMax - heightMin) / 65535;
    for (let i = 0; i < N * N; i++) this.heights[i] = heightMin + (height[i * 4] * 256 + height[i * 4 + 1]) * scale;
    this.buildSurface(height, masks);
    this.buildBounds();
  }

  /** Terrain height in metres at any world position. Matches heightAt() in glsl.js. */
  height(x, z) {
    const px = x / CELL - 0.5, pz = z / CELL - 0.5, ix = Math.floor(px), iz = Math.floor(pz);
    const wx = spline(px - ix), wz = spline(pz - iz);
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const row = ((iz + j - 1) & MASK) * N;
      let line = 0;
      for (let i = 0; i < 4; i++) line += wx[i] * this.heights[row + ((ix + i - 1) & MASK)];
      sum += wz[j] * line;
    }
    return sum;
  }

  /** Height of whatever you would hit: land or sea. */
  surface(x, z) { return Math.max(this.height(x, z), 0); }

  /** How much of the sun a point receives, by walking towards it. */
  sunVisibility(position, sun) {
    const flat = Math.hypot(sun.x, sun.z), rise = sun.y / Math.max(flat, 1e-3);
    let light = 1;
    for (let t = 60; t < 24000 && position.y + t * rise < heightMax; t *= 1.22) {
      const clear = position.y + t * rise - this.height(position.x + (sun.x / flat) * t, position.z + (sun.z / flat) * t);
      light = Math.min(light, clear / (t * 0.012 + 10) + 0.5);
    }
    return THREE.MathUtils.clamp(light, 0, 1);
  }

  /** Lowest and highest ground in a square node; level 0 covers 8 cells. */
  bounds(level, x, z) {
    const { data, width } = this.pyramid[level], i = (((z % width) + width) % width * width + ((x % width) + width) % width) * 2;
    return [data[i], data[i + 1]];
  }

  buildSurface(source, masks) {
    const { heights } = this, surface = new Uint8Array(N * N * 4), half = N / 2;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const dx = heights[y * N + ((x + 1) & MASK)] - heights[y * N + ((x - 1) & MASK)];
      const dy = heights[((y + 1) & MASK) * N + x] - heights[((y - 1) & MASK) * N + x];
      const s = 1 / Math.hypot(dx, dy, 2 * CELL);
      surface[i * 4] = 127.5 - dx * s * 127.5;
      surface[i * 4 + 1] = 127.5 - dy * s * 127.5;
      surface[i * 4 + 2] = source[i * 4 + 2];
      surface[i * 4 + 3] = masks[((y >> 1) * half + (x >> 1)) * 4];
    }
    const sediment = new Uint8Array(half * half);
    for (let i = 0; i < half * half; i++) sediment[i] = masks[i * 4 + 1];
    this.textures = {
      height: texture(this.heights, N, THREE.RedFormat, THREE.FloatType, false),
      surface: texture(surface, N, THREE.RGBAFormat, THREE.UnsignedByteType, true),
      sediment: texture(sediment, half, THREE.RedFormat, THREE.UnsignedByteType, true),
    };
  }

  buildBounds() {
    this.pyramid = [];
    for (let width = N / 8; width >= 1; width /= 2) {
      const data = new Float32Array(width * width * 2), below = this.pyramid.at(-1);
      for (let z = 0; z < width; z++) for (let x = 0; x < width; x++) {
        let lo = Infinity, hi = -Infinity;
        if (below) {
          for (let k = 0; k < 4; k++) {
            const i = ((z * 2 + (k >> 1)) * below.width + x * 2 + (k & 1)) * 2;
            lo = Math.min(lo, below.data[i]); hi = Math.max(hi, below.data[i + 1]);
          }
        } else {
          for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) {
            const h = this.heights[((z * 8 + j) & MASK) * N + ((x * 8 + i) & MASK)];
            lo = Math.min(lo, h); hi = Math.max(hi, h);
          }
        }
        data.set([lo, hi], (z * width + x) * 2);
      }
      this.pyramid.push({ width, data });
    }
  }
}

/** Uniform cubic B-spline weights. */
function spline(t) {
  const t2 = t * t, t3 = t2 * t;
  return [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
}
