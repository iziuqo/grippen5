/** Paint: camouflage schemes, panel lines and wear, all drawn on canvases at start-up. */
import * as THREE from 'three';

/** `fields` are extra splinter colours; `accent` marks the fin band. */
export const LIVERIES = {
  grey: { label: 'Flygvapnet grey', upper: '#6f777d', lower: '#99a1a5', fields: ['#646c73'], accent: '#d9a514', swatch: ['#6f777d', '#99a1a5'], number: '39' },
  splinter: { label: 'Splinter', upper: '#4c5a3a', lower: '#97a0a6', fields: ['#2e3a2a', '#7a6547', '#a3946f'], accent: '#d8661c', swatch: ['#4c5a3a', '#7a6547'], number: '37' },
  brazil: { label: 'F-39E Brazil', upper: '#59636b', lower: '#8d979d', fields: ['#4b555d'], accent: '#1f8a3f', second: '#f0c419', swatch: ['#59636b', '#1f8a3f'], number: '4100' },
  arctic: { label: 'Arctic', upper: '#d6dbdf', lower: '#c4ccd2', fields: ['#8d9ba6', '#59687a'], accent: '#c22a22', swatch: ['#e3e8eb', '#59687a'], number: '01' },
};

/** Small seeded generator, so the paint is the same on every visit. */
function random(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width; element.height = height;
  return [element, element.getContext('2d')];
}

function toTexture(element, colour, repeat = false) {
  const map = new THREE.CanvasTexture(element);
  map.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.anisotropy = 16;
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

/** Top view of the camouflage, 16 m square. Alpha is unused; the belly colour is a uniform. */
export function camouflage({ upper, fields }) {
  const size = 1024, [element, c] = canvas(size, size), next = random(fields.length * 97 + 5);
  c.fillStyle = upper; c.fillRect(0, 0, size, size);
  if (fields.length === 1) {
    c.filter = 'blur(14px)';                       /* two close greys with soft edges */
    for (let i = 0; i < 9; i++) blob(c, fields[0], next, size);
    c.filter = 'none';
  } else {
    for (let i = 0; i < 46; i++) shard(c, fields[i % fields.length], next, size);
  }
  return toTexture(element, true, true);
}

function shard(c, colour, next, size) {
  const x = next() * size, y = next() * size, turn = Math.floor(next() * 8) * Math.PI / 4 + 0.35, r = 60 + next() * 130;
  c.fillStyle = colour; c.beginPath();
  for (let i = 0; i < 4; i++) { const a = turn + i * 1.57 + next() * 0.7, d = r * (0.45 + next()); c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); }
  c.fill();
}

function blob(c, colour, next, size) {
  c.fillStyle = colour; c.beginPath();
  c.ellipse(next() * size, next() * size, 90 + next() * 130, 50 + next() * 70, next() * 3, 0, 7); c.fill();
}

/**
 * Surface detail for one part. Red = paint shading, green = roughness, blue = relief.
 * Lines are given in UV space, so each part describes its own panels.
 */
export function detail(width, height, lines, seed) {
  const [element, c] = canvas(width, height), next = random(seed);
  c.fillStyle = 'rgb(246,118,200)'; c.fillRect(0, 0, width, height);

  /* Panels fade and get replaced at different times, so neighbours never quite match. */
  for (let i = 0; i < 150; i++) {
    const v = 236 + next() * 19, w = (0.02 + next() * 0.07) * width, h = (0.02 + next() * 0.08) * height;
    c.fillStyle = `rgba(${v},${105 + next() * 45},200,0.55)`;
    c.fillRect(next() * width, next() * height, w, h);
  }
  /* Grime streaks along the airflow. */
  for (let i = 0; i < 500; i++) {
    const x = next() * width, y = next() * height, l = (0.01 + next() * 0.05) * (lines.flow === 'x' ? width : height);
    c.strokeStyle = `rgba(190,150,196,${0.03 + next() * 0.08})`; c.lineWidth = 1 + next() * 5;
    c.beginPath(); c.moveTo(x, y); c.lineTo(lines.flow === 'x' ? x + l : x, lines.flow === 'x' ? y : y + l); c.stroke();
  }
  const segment = (x0, y0, x1, y1, fasteners) => {
    c.strokeStyle = 'rgba(200,150,190,0.45)'; c.lineWidth = 5; stroke(c, x0, y0, x1, y1);
    c.strokeStyle = 'rgb(118,170,60)'; c.lineWidth = 1.7; stroke(c, x0, y0, x1, y1);
    if (!fasteners) return;
    const length = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / length * 7, ny = (x1 - x0) / length * 7;
    c.fillStyle = 'rgb(196,150,150)';
    for (let d = 8; d < length; d += 15) c.fillRect(x0 + (x1 - x0) * d / length + nx - 1, y0 + (y1 - y0) * d / length + ny - 1, 2.2, 2.2);
  };
  for (const [x0, y0, x1, y1, plain] of lines.segments) segment(x0 * width, y0 * height, x1 * width, y1 * height, !plain);
  for (const [x, y, w, h] of lines.hatches ?? []) {
    c.strokeStyle = 'rgb(128,170,70)'; c.lineWidth = 1.8; c.beginPath(); c.roundRect(x * width, y * height, w * width, h * height, 6); c.stroke();
    c.fillStyle = 'rgba(228,140,200,0.35)'; c.fill();
  }
  return toTexture(element, false);
}

function stroke(c, x0, y0, x1, y1) { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); }

/** Transparent decal with a national-style roundel, a number or a warning stencil. */
export function marking(kind, livery) {
  const [element, c] = canvas(512, 512), accent = livery.accent;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  if (kind === 'roundel') {
    const rings = livery.second ? ['#2e7d46', livery.second, '#2b4d86'] : ['#d6b23c', '#2c5f9e', '#2c5f9e'];
    rings.forEach((colour, i) => { c.fillStyle = colour; c.beginPath(); c.arc(256, 256, 230 - i * 46, 0, 7); c.fill(); });
    c.fillStyle = livery.second ? '#e8ecef' : '#d6b23c';
    for (let i = 0; i < 3; i++) star(c, 256 + Math.sin(i * 2.094) * 62, 256 - Math.cos(i * 2.094) * 62, 34);
  } else if (kind === 'number') {
    c.fillStyle = 'rgba(28,32,36,0.92)'; c.font = `700 ${livery.number.length > 2 ? 190 : 330}px "Familjen Grotesk", Arial, sans-serif`;
    c.fillText(livery.number, 256, 270);
  } else {
    c.strokeStyle = accent; c.lineWidth = 26; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(256, 420); c.lineTo(90, 130); c.lineTo(422, 130); c.closePath(); c.stroke();
    c.fillStyle = accent; c.font = '700 74px Arial, sans-serif'; c.fillText('FARA', 256, 205);
  }
  return toTexture(element, true);
}

function star(c, x, y, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, d = i % 2 ? r * 0.42 : r; c.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d); }
  c.fill();
}
