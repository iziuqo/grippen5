/** What the player is asked to do. Every mission has the same shape: begin, update, status, markers. */
import * as THREE from 'three';
import { ROUTE } from './route.js';

export const MISSIONS = {
  run: { label: 'Fjord run', brief: '26 gates, 39 km, below 350 m. Beat the clock.' },
  intercept: { label: 'Intercept', brief: 'Three waves of armed drones. Missiles, cannon, flares.' },
  free: { label: 'Free flight', brief: 'No clock, no targets. Just you and the coast.' },
};

const GATE_RADIUS = 85, CEILING = 350, MISS_PENALTY = 4;
const MEDALS = [['Gold', 112], ['Silver', 128], ['Bronze', 155]];

export const formatTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const headingTo = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));

/** Time trial through the fjord. */
class FjordRun {
  constructor({ scene, effects, heightfield, sound }) {
    Object.assign(this, { scene, sound });
    this.points = ROUTE.map(([x, z], i) => new THREE.Vector3(x, Math.max(heightfield.surface(x, z) + 90, 120 + Math.sin(i * 1.7) * 45), z));
    const curve = new THREE.CatmullRomCurve3(this.points);
    this.normals = this.points.map((_, i) => curve.getTangent(i / (this.points.length - 1)));
    this.geometry = gateGeometry();
    this.materials = { next: effects.lineMaterial(0x7dffb4, 2.6), later: effects.lineMaterial(0xffffff, 0.55) };
    this.gates = this.points.map((p, i) => {
      const mesh = new THREE.Mesh(this.geometry, this.materials.later);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.normals[i]);
      mesh.renderOrder = 4; mesh.frustumCulled = false; scene.add(mesh);
      return mesh;
    });
    this.relative = new THREE.Vector3();
  }

  begin() {
    Object.assign(this, { next: 0, time: 0, penalty: 0, missed: 0, above: 0, done: null });
    const start = this.points[0].clone().addScaledVector(this.normals[0], -2600);
    start.y = 190;
    return { position: start, heading: headingTo(start, this.points[0]), speed: 270 };
  }

  update(dt, flight, events) {
    if (this.next > 0) this.time += dt;
    const side = this.relative.subVectors(flight.position, this.points[this.next]).dot(this.normals[this.next]);
    const off = this.relative.addScaledVector(this.normals[this.next], -side).length();
    if (side > 0 && off < 1100) {
      if (off < GATE_RADIUS) this.sound.play('gate');
      else if (this.next > 0) { this.missed++; this.penalty += MISS_PENALTY; events.message(`Missed gate, +${MISS_PENALTY} s`); this.sound.play('deny'); }
      if (++this.next === this.points.length) return this.finish(events);
    }
    this.above = flight.position.y > CEILING ? this.above + dt : 0;
    if (this.above > 1.5) { this.penalty += dt; events.message('Above 350 m: clock runs double', 0.3); }
  }

  finish(events) {
    this.next = this.points.length - 1;
    const total = this.time + this.penalty, medal = MEDALS.find(([, limit]) => total <= limit)?.[0];
    events.finish({
      title: medal ? `${medal} run` : 'Run complete', score: total, lowerIsBetter: true, headline: formatTime(total),
      rows: [['Gates cleared', `${this.points.length - this.missed} of ${this.points.length}`], ['Penalties', `${this.penalty.toFixed(1)} s`], ['Next medal', nextMedal(total)]],
    });
  }

  markers() { return [{ kind: 'gate', position: this.points[this.next] }]; }

  status() { return { left: formatTime(this.time + this.penalty), right: `Gate ${this.next + 1} of ${this.points.length}` }; }

  draw(origin) {
    this.gates.forEach((mesh, i) => {
      const ahead = i - this.next;
      mesh.visible = ahead >= 0 && ahead < 5;
      mesh.material = ahead === 0 ? this.materials.next : this.materials.later;
      mesh.position.subVectors(this.points[i], origin);
    });
  }

  hide() { for (const mesh of this.gates) mesh.visible = false; }
}

function nextMedal(total) {
  const better = [...MEDALS].reverse().find(([, limit]) => limit < total);
  return better ? `${better[0]} at ${formatTime(better[1])}` : 'None left to win';
}

/** A thin octagonal frame; u runs across the bar so the shader can soften its edges. */
function gateGeometry() {
  const positions = [], uvs = [], index = [], sides = 8;
  for (let i = 0; i <= sides; i++) for (const e of [-1, 1]) {
    const a = ((i + 0.5) / sides) * Math.PI * 2, r = GATE_RADIUS + e * 1.6;
    positions.push(Math.cos(a) * r, Math.sin(a) * r, 0); uvs.push(e * 0.5 + 0.5, 0.5);
  }
  for (let i = 0; i < sides; i++) { const k = i * 2; index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(index);
  return g;
}

/** Waves of drones that fight back a little more each time. */
class Intercept {
  constructor({ weapons }) { this.weapons = weapons; }

  begin() {
    Object.assign(this, { wave: 0, time: 0, kills: 0, pause: 1.5 });
    const [x, z] = ROUTE[4];
    return { position: new THREE.Vector3(x, 1500, z), heading: Math.PI, speed: 260 };
  }

  update(dt, flight, events) {
    this.time += dt;
    if (this.weapons.drones.length) return;
    this.pause -= dt;
    if (this.pause > 0) return;
    if (this.wave === 3) return this.finish(events);
    this.launchWave(flight, events);
  }

  launchWave(flight, events) {
    this.wave++; this.pause = 3;
    const count = this.wave + 1, forward = Math.atan2(-flight.z.x, flight.z.z), { weapons } = this;
    if (this.wave > 1) { const { shots, hits } = weapons; weapons.rearm(); Object.assign(weapons, { shots, hits }); }
    for (let i = 0; i < count; i++) {
      const angle = forward + (i - (count - 1) / 2) * 0.35, distance = 5200 + i * 500;
      const position = new THREE.Vector3(Math.sin(angle) * distance, 0, -Math.cos(angle) * distance).add(flight.position);
      position.y = Math.max(weapons.heightfield.surface(position.x, position.z) + 500, 1300 + i * 200);
      weapons.spawn(position, angle + Math.PI * (0.5 + i), (this.wave - 1) / 2);
    }
    events.message(`Wave ${this.wave} of 3: ${count} drones`, 3);
  }

  finish(events) {
    const { shots, hits } = this.weapons;
    events.finish({
      title: 'Airspace clear', score: this.time, lowerIsBetter: true, headline: formatTime(this.time),
      rows: [['Drones destroyed', String(this.kills)], ['Missile hits', shots ? `${hits} of ${shots}` : 'None fired'], ['Hull', events.hull()]],
    });
  }

  markers() { return []; }
  status() { return { left: formatTime(this.time), right: this.wave ? `Wave ${this.wave} of 3, ${this.weapons.drones.length} left` : 'Contacts inbound' }; }
  draw() {}
  hide() {}
}

class FreeFlight {
  begin() { return { position: new THREE.Vector3(ROUTE[3][0], 420, ROUTE[3][1]), heading: Math.PI, speed: 240 }; }
  update() {}
  markers() { return []; }
  status() { return null; }
  draw() {}
  hide() {}
}

export const createMissions = (context) => ({ run: new FjordRun(context), intercept: new Intercept(context), free: new FreeFlight() });
