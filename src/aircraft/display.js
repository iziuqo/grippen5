/** The wide cockpit display: a moving map beside engine and stores data, redrawn a few times per second. */
import * as THREE from 'three';
import { WORLD } from '../config.js';

const W = 1024, H = 410, MAP = 512, INTERVAL = 0.12;

export class CockpitDisplay {
  constructor(heightfield) {
    this.canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    this.c = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.map = chart(heightfield);
    this.age = 1;
  }

  update(dt, flight, target) {
    this.age += dt;
    if (this.age < INTERVAL) return;
    this.age = 0;
    const { c } = this;
    c.fillStyle = '#03080a'; c.fillRect(0, 0, W, H);
    this.drawMap(flight, target);
    this.drawData(flight);
    this.texture.needsUpdate = true;
  }

  drawMap(flight, target) {
    const { c, map } = this, zoom = 9, cx = 300, cy = 270, scale = (MAP / WORLD.size) * zoom;
    c.save(); c.beginPath(); c.roundRect(14, 14, 572, H - 28, 14); c.clip();
    c.translate(cx, cy); c.rotate(-flight.heading * Math.PI / 180); c.scale(zoom, zoom);
    const wrap = (v) => ((v / WORLD.size) % 1 + 1) % 1 * MAP, x = wrap(flight.position.x), y = wrap(flight.position.z);
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) c.drawImage(map, i * MAP - x, j * MAP - y);
    c.restore();
    c.strokeStyle = 'rgba(160,255,200,0.4)'; c.lineWidth = 2;
    for (const r of [90, 180]) { c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke(); }
    if (target) {
      const a = -flight.heading * Math.PI / 180, dx = (target.position.x - flight.position.x) * scale, dz = (target.position.z - flight.position.z) * scale;
      c.strokeStyle = '#ff6a4d'; c.lineWidth = 4; c.strokeRect(cx + dx * Math.cos(a) - dz * Math.sin(a) - 9, cy + dx * Math.sin(a) + dz * Math.cos(a) - 9, 18, 18);
    }
    c.fillStyle = '#eafff2'; c.beginPath(); c.moveTo(cx, cy - 18); c.lineTo(cx + 12, cy + 13); c.lineTo(cx, cy + 6); c.lineTo(cx - 12, cy + 13); c.fill();
  }

  drawData(flight) {
    const { c } = this, rows = [['RPM', flight.thrust], ['AB', flight.burner], ['G', Math.max(flight.load, 0) / 9]];
    c.textBaseline = 'middle';
    rows.forEach(([name, value], i) => {
      const y = 62 + i * 58;
      c.fillStyle = '#7fd6a4'; c.font = '700 26px "B612 Mono", monospace'; c.fillText(name, 616, y);
      c.fillStyle = '#12332a'; c.fillRect(700, y - 9, 290, 18);
      c.fillStyle = value > 0.9 ? '#ffb35c' : '#8dffb6'; c.fillRect(700, y - 9, 290 * Math.min(value, 1), 18);
    });
    c.fillStyle = '#eafff2'; c.font = '700 52px "B612 Mono", monospace';
    c.fillText(`${Math.round(flight.indicated * 1.944)} kt`, 612, 262); c.fillText(`${Math.round(flight.position.y)} m`, 612, 336);
  }
}

/** Shaded relief of the whole tile. */
function chart(heightfield) {
  const canvas = Object.assign(document.createElement('canvas'), { width: MAP, height: MAP }), c = canvas.getContext('2d'), image = c.createImageData(MAP, MAP), step = WORLD.size / MAP;
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const h = heightfield.height(x * step, y * step), shade = h > 0 ? 0.65 + (h - heightfield.height((x + 1) * step, (y + 1) * step)) / 420 : 1, k = Math.min(Math.max(h, 0) / 1600, 1);
    image.data.set(h > 0 ? [(34 + 90 * k) * shade, (62 + 60 * k) * shade, (44 + 70 * k) * shade, 255] : [8, 26, 40, 255], (y * MAP + x) * 4);
  }
  c.putImageData(image, 0, 0);
  return canvas;
}
