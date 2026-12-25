/**
 * Procedural geometry for the airframe.
 * Drawing convention: stations `s` run in metres from the nose tip to the tail, x is right, y is up.
 * World convention: the nose points to -z and the origin is the centre of gravity, so z = s - CG.
 */
import * as THREE from 'three';

export const CG = 8.2;
export const LENGTH = 15.2;
/** Station of the straight elevon hinge line. */
export const HINGE = 12.42;

/** Smooth interpolation through rows of [station, ...values]. */
export function curve(rows) {
  return (s) => {
    let i = 0;
    while (i < rows.length - 2 && s > rows[i + 1][0]) i++;
    const a = rows[Math.max(i - 1, 0)], b = rows[i], c = rows[i + 1], d = rows[Math.min(i + 2, rows.length - 1)];
    const h = c[0] - b[0], t = THREE.MathUtils.clamp((s - b[0]) / h, 0, 1), t2 = t * t, t3 = t2 * t;
    return b.slice(1).map((v, k) => {
      const m0 = slope(a[0], a[k + 1], b[0], v, c[0], c[k + 1]), m1 = slope(b[0], v, c[0], c[k + 1], d[0], d[k + 1]);
      return (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * h * m0 + (3 * t2 - 2 * t3) * c[k + 1] + (t3 - t2) * h * m1;
    });
  };
}

/** Monotone tangent, so interpolated outlines never overshoot. */
function slope(x0, y0, x1, y1, x2, y2) {
  const a = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0, b = x2 > x1 ? (y2 - y1) / (x2 - x1) : 0;
  return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
}

/** Point on a superellipse with separate upper and lower halves. */
export function superellipse(angle, halfWidth, up, down, power) {
  const c = Math.cos(angle), s = Math.sin(angle), e = 2 / power;
  return [Math.sign(c) * Math.abs(c) ** e * halfWidth, Math.sign(s) * Math.abs(s) ** e * (s > 0 ? up : down)];
}

/** Rounded rectangle, traced by angle so that every section has the same vertex layout. */
export function roundedBox(t, x0, x1, y0, y1, r) {
  const w = x1 - x0 - 2 * r, h = y1 - y0 - 2 * r, arc = (Math.PI / 2) * r, total = 2 * (w + h) + 4 * arc;
  let d = (((t % 1) + 1) % 1) * total;
  const sides = [[x0 + r, y0, 1, 0, w], [x1, y0 + r, 0, 1, h], [x1 - r, y1, -1, 0, w], [x0, y1 - r, 0, -1, h]];
  const centres = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  for (let i = 0; i < 4; i++) {
    const [x, y, dx, dy, length] = sides[i], [cx, cy, start] = centres[i];
    if (d <= length) return [x + dx * d, y + dy * d];
    d -= length;
    if (d <= arc) return [cx + Math.cos(start + d / r) * r, cy + Math.sin(start + d / r) * r];
    d -= arc;
  }
  return [x0 + r, y0];
}

/**
 * Builds a surface from a grid of points.
 * @param {(i: number, j: number) => number[]} point returns [x, y, z, u, v]
 * @param {boolean} closed whether the last column meets the first, so that shading is seamless there
 */
export function grid(rows, columns, point, closed = false) {
  const positions = [], uvs = [], indices = [], row = columns + 1;
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= columns; j++) {
    const [x, y, z, u, v] = point(i / rows, j / columns);
    positions.push(x, y, z); uvs.push(u, v);
  }
  for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) {
    const a = i * row + j;
    indices.push(a, a + 1, a + row, a + row, a + 1, a + row + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  if (closed) {
    const n = geometry.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i <= rows; i++) {
      const p = i * row, q = p + columns;
      a.fromBufferAttribute(n, p).add(b.fromBufferAttribute(n, q)).normalize();
      n.setXYZ(p, a.x, a.y, a.z); n.setXYZ(q, a.x, a.y, a.z);
    }
  }
  return geometry;
}

/** Turns faces outwards. Works for any roughly convex or closed part. */
export function outward(geometry) {
  const p = geometry.attributes.position, index = geometry.index.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), centre = new THREE.Vector3();
  geometry.computeBoundingBox(); geometry.boundingBox.getCenter(centre);
  let volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    a.fromBufferAttribute(p, index[i]).sub(centre); b.fromBufferAttribute(p, index[i + 1]).sub(centre); c.fromBufferAttribute(p, index[i + 2]).sub(centre);
    volume += a.dot(b.cross(c));
  }
  return volume < 0 ? invert(geometry) : geometry;
}

export function invert(geometry) {
  const index = geometry.index.array, normal = geometry.attributes.normal;
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

/** Mirrors a right-hand part to the left. */
export function mirrored(geometry) {
  const copy = geometry.clone(), index = copy.index.array;
  copy.scale(-1, 1, 1);
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  return copy;
}

/** Thin symmetric aerofoil: half thickness at chord fraction c, sharp at the back. */
const foil = (c) => 2.6 * (0.2969 * Math.sqrt(c) * 0.75 - 0.05 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.0866 * c ** 4) + 0.0012;

/**
 * A lifting surface between chord fractions `from` and `to`.
 * @param {number[][]} stations rows of [span, leading edge s, trailing edge s, height, thickness ratio]
 * @param {object} options `vertical` stands the surface up as a fin; `cut` ('front' or 'back') splits the
 *   surface along the straight hinge line at station HINGE instead of at chord fractions
 */
export function surface(stations, { from = 0, to = 1, cut, vertical = false, steps = 1 } = {}) {
  const N = 26, spans = [];
  stations.forEach((row, i) => {
    if (i) for (let k = 1; k < steps; k++) spans.push(row.map((v, j) => stations[i - 1][j] + (v - stations[i - 1][j]) * (k / steps)));
    spans.push(row);
  });
  const last = spans.length - 1;
  const point = (i, j) => {
    /* Rows 0 and last collapse to close the ends. */
    const r = Math.round(i * (last + 2)), [span, le, te, height, ratio] = spans[Math.min(Math.max(r - 1, 0), last)];
    const cap = r === 0 || r === last + 2 ? 0 : 1, k = j * 2 - 1, q = Math.abs(k);
    const chord = te - le, split = (HINGE - le) / chord, a = cut === 'back' ? split : from, b = cut === 'front' ? split : to;
    const c = a + (b - a) * (a === 0 ? q * q : q);
    const half = foil(c) * ratio * chord * cap * (a > 0 && q < 0.04 ? 0.6 : 1), t = Math.sign(k) * half, s = le + chord * c;
    return vertical ? [t, span, s - CG, s / LENGTH, span / 4] : [span, height + t, s - CG, 0.5 + span / 9, s / LENGTH];
  };
  return outward(grid(last + 2, N * 2, point));
}

/** Body of revolution along z from rows of [station, radius]. */
export function turned(rows, segments = 32, { inside = false } = {}) {
  const profile = curve(rows), s0 = rows[0][0], s1 = rows.at(-1)[0], steps = Math.max(rows.length * 6, 12);
  const g = outward(grid(steps, segments, (i, j) => {
    const s = s0 + (s1 - s0) * i, [r] = profile(s), a = j * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r, s, i, j];
  }, true));
  return inside ? invert(g) : g;
}
