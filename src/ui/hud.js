/**
 * Head-up display, drawn on a 2D canvas over the scene. Symbols that refer to the outside world (horizon, flight
 * path, targets, gates) are projected through the real camera, so they stay glued to what they describe.
 */
import * as THREE from 'three';

const DEG = 180 / Math.PI;
const COLORS = { cockpit: '#8dffb6', outside: '#ffffff', alert: '#ff6a4d', cue: '#8dffb6' };
const FONT = '"B612 Mono", ui-monospace, Menlo, monospace';

export class Hud {
  constructor(canvas) {
    this.canvas = canvas; this.c = canvas.getContext('2d');
    this.v = new THREE.Vector3(); this.matrix = new THREE.Matrix4(); this.messages = null;
  }

  resize(width, height) {
    const ratio = Math.min(window.devicePixelRatio, 2);
    this.canvas.width = width * ratio; this.canvas.height = height * ratio; this.ratio = ratio; this.w = width; this.h = height;
    this.small = width < 720;
  }

  message(text, seconds = 1.8) { this.messages = { text, left: seconds }; }

  clear() { this.c.setTransform(1, 0, 0, 1, 0, 0); this.c.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  /** Projects a direction from the camera. Returns null when it is behind. */
  direction(x, y, z) {
    const p = this.v.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    if (p.z > -1e-3) return null;
    p.applyMatrix4(this.camera.projectionMatrix);
    return [(p.x * 0.5 + 0.5) * this.w, (0.5 - p.y * 0.5) * this.h];
  }

  point(position) { return this.direction(position.x - this.origin.x, position.y - this.origin.y, position.z - this.origin.z); }

  draw({ dt, camera, origin, flight, view, status, markers, weapons, armed, hull, altitudeAboveGround, time }) {
    Object.assign(this, { camera, origin });
    this.clear();
    const { c } = this;
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.colour = view === 'cockpit' ? COLORS.cockpit : COLORS.outside;
    c.lineWidth = 1.6; c.lineJoin = c.lineCap = 'round'; c.textBaseline = 'middle';
    c.shadowColor = 'rgba(4,14,22,0.75)'; c.shadowBlur = 4;
    this.ink(this.colour);
    if (view !== 'flyby') {
      if (view === 'cockpit') this.ladder(flight);
      this.flightPath(flight, view);
      this.tapes(flight, altitudeAboveGround);
      this.headingTape(flight, view);
    }
    if (armed) this.combat(flight, weapons, view, time);
    if (view !== 'flyby') {
      markers.forEach((m) => this.gate(m, flight));
      if (view !== 'cockpit') this.energy(flight);
    }
    this.header(status, hull);
    this.alerts(flight, altitudeAboveGround, armed ? weapons.threats : [], time, dt);
  }

  ink(colour) { this.c.strokeStyle = this.c.fillStyle = colour; }
  font(size, weight = 400) { this.c.font = `${weight} ${size}px ${FONT}`; }
  text(string, x, y, align = 'left') { this.c.textAlign = align; this.c.fillText(string, x, y); }
  line(...points) { const { c } = this; c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); }

  ladder(flight) {
    const { c } = this, h = Math.atan2(-flight.z.x, flight.z.z), nose = Math.round((flight.pitch * DEG) / 5) * 5, half = Math.min(this.w * 0.09, 90);
    this.font(13);
    for (let p = nose - 15; p <= nose + 15; p += 5) {
      if (Math.abs(p) > 90) continue;
      const cos = Math.cos(p / DEG), sin = Math.sin(p / DEG), a = this.direction(Math.sin(h) * cos, sin, -Math.cos(h) * cos), b = this.direction(Math.sin(h + 0.02) * cos, sin, -Math.cos(h + 0.02) * cos);
      if (!a || !b) continue;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]), wide = p === 0 ? half * 1.9 : half, gap = half * 0.45, tick = p > 0 ? 9 : -9;
      c.save(); c.translate(...a); c.rotate(angle); c.setLineDash(p < 0 ? [9, 6] : []);
      this.line([gap, p ? tick : 0], [gap, 0], [wide, 0]); this.line([-gap, p ? tick : 0], [-gap, 0], [-wide, 0]);
      c.setLineDash([]);
      if (p) { this.text(String(Math.abs(p)), wide + 8, 0); this.text(String(Math.abs(p)), -wide - 8, 0, 'right'); }
      c.restore();
    }
  }

  flightPath(flight, view) {
    const { c } = this, v = flight.path, at = this.direction(v.x, v.y, v.z);
    if (at) { const [x, y] = at; c.beginPath(); c.arc(x, y, 7, 0, 7); c.stroke(); this.line([x - 20, y], [x - 7, y]); this.line([x + 7, y], [x + 20, y]); this.line([x, y - 15], [x, y - 7]); }
    const nose = this.direction(-flight.z.x, -flight.z.y, -flight.z.z);
    if (nose) { const [x, y] = nose, s = view === 'cockpit' ? 10 : 7; this.line([x - s * 1.6, y], [x - s * 0.7, y], [x, y + s * 0.8], [x + s * 0.7, y], [x + s * 1.6, y]); }
  }

  /** Speed on the left, altitude on the right: a big readout with a moving scale behind it. */
  tapes(flight, ground) {
    const { c, small } = this, cy = this.h * (small ? 0.40 : 0.5), reach = small ? 70 : 118, x0 = small ? 74 : Math.max(this.w * 0.5 - 430, 110), x1 = this.w - x0;
    const knots = flight.indicated * 1.944, feet = flight.position.y;
    const scale = (x, value, step, pixels, side, format) => {
      this.font(13); c.globalAlpha = 0.75;
      for (let k = Math.ceil((value - reach / pixels * step) / step); k * step <= value + reach / pixels * step; k++) {
        const y = cy - ((k * step - value) / step) * pixels; if (k < 0 || (y > cy - 42 && y < cy + 20)) continue;
        this.line([x, y], [x + side * (k % 2 ? 6 : 11), y]);
        if (k % 2 === 0) this.text(format(k * step), x + side * 17, y, side > 0 ? 'left' : 'right');
      }
      c.globalAlpha = 1;
    };
    if (!small) { scale(x0, knots, 25, 26, -1, String); scale(x1, feet, 50, 26, 1, String); }
    const box = (x, side, big, unit, below) => {
      const w = small ? 62 : 78, left = side < 0 ? x - w : x;
      c.save(); c.shadowBlur = 0; c.fillStyle = 'rgba(6,18,26,0.42)'; c.beginPath(); c.roundRect(left - 6, cy - 17, w + 12, 34, 5); c.fill(); c.restore();
      this.font(small ? 19 : 23, 700); this.text(big, side < 0 ? x : x + w, cy + 1, 'right');
      this.font(13); below.forEach((line, i) => this.text(line, side < 0 ? x : x + w, cy + (small ? 32 : 146) + i * 19, 'right')); this.text(unit, side < 0 ? x : x + w, cy - 29, 'right');
    };
    box(x0, -1, String(Math.round(knots)), 'kt', [`M ${flight.mach.toFixed(2)}`, `G ${flight.load.toFixed(1)}`, `α ${(flight.alpha * DEG).toFixed(0)}°`]);
    box(x1, 1, String(Math.round(feet)), 'm', [`R ${Math.round(Math.max(ground, 0))}`, `${flight.velocity.y >= 0 ? '+' : '−'}${Math.abs(flight.velocity.y).toFixed(0)} m/s`]);
  }

  headingTape(flight, view) {
    const { c } = this, y = this.small ? 104 : 46, half = Math.min(this.w * 0.24, 210), per = this.small ? 5 : 7, x0 = this.w / 2;
    this.font(13);
    for (let d = Math.ceil((flight.heading - half / per) / 5) * 5; d <= flight.heading + half / per; d += 5) {
      const x = x0 + (d - flight.heading) * per, name = ((d % 360) + 360) % 360; c.globalAlpha = Math.min(1, (half - Math.abs(x - x0)) / 60);
      this.line([x, y], [x, y + (d % 10 ? 4 : 8)]);
      if (d % 30 === 0) this.text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[name] ?? String(name).padStart(3, '0'), x, y - 11, 'center');
    }
    c.globalAlpha = 1;
    this.line([x0 - 6, y + 20], [x0, y + 12], [x0 + 6, y + 20]);
    if (view === 'cockpit' || !this.small) { this.font(14, 700); this.text(String(Math.round(flight.heading) % 360).padStart(3, '0'), x0, y + 32, 'center'); }
  }

  /** Throttle bar; the last tenth is the afterburner gate. */
  energy(flight) {
    if (this.small) return;
    const { c } = this, w = 190, x = this.w / 2 - w / 2, y = this.h - 42, t = flight.controls.throttle;
    c.globalAlpha = 0.35; c.fillRect(x, y, w, 4); c.globalAlpha = 1;
    c.fillRect(x, y, w * Math.min(t, 0.9), 4);
    if (t > 0.9) { this.ink('#ffb35c'); c.fillRect(x + w * 0.9, y, w * (t - 0.9), 4); this.ink(this.colour); }
    this.line([x + w * 0.9, y - 4], [x + w * 0.9, y + 8]);
    this.font(13); this.text(flight.burner > 0.1 ? 'Afterburner' : `Throttle ${Math.round((Math.min(t, 0.9) / 0.9) * 100)}%`, this.w / 2, y - 14, 'center');
    if (flight.controls.brake) this.text('Airbrake', this.w / 2, y + 18, 'center');
  }

  header(status, hull) {
    if (!status && hull === null) return;
    const y = this.small ? 30 : 40, x = this.small ? 18 : 34;
    if (status) { this.font(this.small ? 20 : 26, 700); this.text(status.left, x, y); this.font(this.small ? 13 : 14); this.text(status.right, x, y + 26); }
    if (hull !== null && hull < 1) { this.ink(COLORS.alert); this.font(14); this.text(`Hull ${Math.round(hull * 100)}%`, x, y + 48); this.ink(this.colour); }
  }

  gate({ position }, flight) {
    const { c } = this, at = this.point(position), distance = position.distanceTo(flight.position);
    this.ink(COLORS.cue);
    if (at && this.inside(at)) {
      const r = Math.max(9, 14 - distance / 400); this.line([at[0], at[1] - r], [at[0] + r, at[1]], [at[0], at[1] + r], [at[0] - r, at[1]], [at[0], at[1] - r]);
      this.font(13); this.text(distance > 950 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance / 10) * 10} m`, at[0], at[1] + r + 14, 'center');
    } else this.arrow(position);
    this.ink(this.colour); c.globalAlpha = 1;
  }

  inside([x, y]) { return x > 40 && y > 60 && x < this.w - 40 && y < this.h - 60; }

  /** Edge arrow towards something off screen. */
  arrow(position) {
    const { c } = this, p = this.v.set(position.x - this.origin.x, position.y - this.origin.y, position.z - this.origin.z).applyMatrix4(this.camera.matrixWorldInverse);
    const a = Math.atan2(-p.y, p.x), r = Math.min(this.w, this.h) * 0.3;
    c.save(); c.translate(this.w / 2 + Math.cos(a) * r, this.h / 2 + Math.sin(a) * r); c.rotate(a); c.beginPath(); c.moveTo(13, 0); c.lineTo(-7, -9); c.lineTo(-3, 0); c.lineTo(-7, 9); c.closePath(); c.fill(); c.restore();
  }

  combat(flight, weapons, view, time) {
    const { c } = this;
    for (const drone of weapons.drones) {
      const chosen = drone === weapons.target, at = this.point(drone.position), distance = drone.position.distanceTo(flight.position);
      this.ink(chosen ? COLORS.cue : this.colour); c.globalAlpha = chosen ? 1 : 0.7;
      if (!at || !this.inside(at)) { if (chosen) this.arrow(drone.position); continue; }
      const s = Math.max(11, Math.min(46, 9000 / distance)), [x, y] = at;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.line([x + i * s, y + j * s * 0.45], [x + i * s, y + j * s], [x + i * s * 0.45, y + j * s]);
      if (!chosen) continue;
      this.font(13); this.text(`${(distance / 1000).toFixed(1)} km`, x, y + s + 14, 'center');
      if (weapons.lock > 0) {
        const r = s * (1.5 + (1 - weapons.lock) * 2.2), done = weapons.lock >= 1;
        c.save(); c.translate(x, y); c.rotate(done ? 0 : time * 2); c.lineWidth = done ? 2.6 : 1.6; this.line([0, -r], [r, 0], [0, r], [-r, 0], [0, -r]); c.restore();
        if (done) this.text('Locked', x, y - r - 12, 'center');
      }
    }
    c.globalAlpha = 1; this.ink(this.colour);
    const lead = weapons.pipper(flight, new THREE.Vector3()), aim = lead && this.point(lead);
    if (aim) { this.ink(COLORS.cue); c.beginPath(); c.arc(aim[0], aim[1], 16, 0, 7); c.stroke(); c.beginPath(); c.arc(aim[0], aim[1], 1.8, 0, 7); c.fill(); this.ink(this.colour); }
    const rows = [['Missiles', weapons.missilesLeft], ['Rounds', weapons.roundsLeft], ['Flares', weapons.flaresLeft]], x = this.w - (this.small ? 18 : 34);
    rows.forEach(([name, count], i) => { this.ink(count ? this.colour : COLORS.alert); this.font(14); this.text(`${name} ${String(count).padStart(3, ' ')}`, x, (this.small ? 30 : 40) + i * 21, 'right'); });
    this.ink(this.colour);
  }

  alerts(flight, ground, threats, time, dt) {
    const { c } = this, x = this.w / 2, blink = time * 5 % 1 < 0.65;
    c.save();
    const sink = -flight.velocity.y, impact = sink > 5 ? ground / sink : Infinity;
    const alert = threats.length ? 'Missile: break and flare' : impact < 3.2 ? 'Pull up' : flight.speed < 75 ? 'Low speed' : null;
    if (alert && blink) { this.ink(COLORS.alert); this.font(this.small ? 20 : 26, 700); this.text(alert, x, this.h * 0.27, 'center'); }
    for (const m of threats) { this.ink(COLORS.alert); const at = this.point(m.position); if (at && this.inside(at)) { c.beginPath(); c.arc(at[0], at[1], 12, 0, 7); c.stroke(); } else this.arrow(m.position); }
    if (this.messages) { this.messages.left -= dt; this.ink(this.colour); c.globalAlpha = Math.min(1, this.messages.left * 3); this.font(this.small ? 15 : 18); this.text(this.messages.text, x, this.h * 0.2, 'center'); if (this.messages.left <= 0) this.messages = null; }
    c.restore();
  }
}
