/** Air combat: target drones, seeker logic, missiles, cannon and flares. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CG, mirrored, surface, turned } from '../aircraft/geometry.js';
import { missileGeometry } from '../aircraft/gripen.js';

const G = 9.81, SEEKER_RANGE = 7000, SEEKER_CONE = Math.cos(THREE.MathUtils.degToRad(14)), LOCK_TIME = 0.9;
const MUZZLE_SPEED = 1025, ROUND_LIFE = 2.2, FIRE_INTERVAL = 60 / 1700;
export const MAGAZINE = { missiles: 6, rounds: 240, flares: 12 };

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), FORWARD = new THREE.Vector3(0, 0, -1);
const look = new THREE.Matrix4(), ORIGIN = new THREE.Vector3();

/** Rotates a direction towards another by at most `angle` radians. */
function steer(direction, wanted, angle) {
  const between = direction.angleTo(wanted);
  if (between < 1e-5) return direction;
  return direction.lerp(wanted, Math.min(1, angle / between)).normalize();
}

/** Where to aim so that something at `speed` meets a moving target. */
export function intercept(from, target, velocity, speed, out) {
  let t = from.distanceTo(target) / speed;
  for (let i = 0; i < 3; i++) t = out.copy(target).addScaledVector(velocity, t).distanceTo(from) / speed;
  return out;
}

class Drone {
  constructor(mesh, position, heading, skill) {
    Object.assign(this, { mesh, skill, alive: true, health: 3, evade: 0, reload: 6 + Math.random() * 6, bank: 0, speed: 215 });
    this.position = position.clone();
    this.direction = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading));
    this.velocity = this.direction.clone().multiplyScalar(this.speed);
    this.goal = new THREE.Vector3();
    this.pick();
  }

  pick() { this.goal.set(this.position.x + (Math.random() - 0.5) * 9000, 700 + Math.random() * 1700, this.position.z + (Math.random() - 0.5) * 9000); }

  update(dt, player, heightfield) {
    const { direction, position } = this, wanted = b.subVectors(this.goal, position);
    if (wanted.length() < 900) this.pick();
    wanted.normalize();
    const chased = c.subVectors(position, player.position), near = chased.length();
    if (near < 2600 && chased.normalize().dot(a.copy(player.velocity).normalize()) > 0.86) this.evade = Math.max(this.evade, 2.5);
    if (this.evade > 0) {
      this.evade -= dt;
      wanted.crossVectors(direction, Y).normalize().multiplyScalar(Math.sin(performance.now() / 1700 + this.skill * 9) > 0 ? 1 : -1).add(a.set(0, Math.sin(performance.now() / 900) * 0.5, 0)).normalize();
    }
    /* Terrain avoidance overrides everything. */
    const ahead = heightfield.surface(position.x + direction.x * 1400, position.z + direction.z * 1400), floor = Math.max(ahead, heightfield.surface(position.x, position.z)) + 260;
    if (position.y < floor) wanted.y = Math.max(wanted.y, (floor - position.y) / 300);
    wanted.normalize();
    const limit = ((this.evade > 0 ? 5.5 : 2.4) + this.skill * 1.5) * G / this.speed, before = a.copy(direction);
    steer(direction, wanted, limit * dt);
    const turn = before.x * direction.z - before.z * direction.x;
    this.bank += (THREE.MathUtils.clamp((turn / Math.max(dt, 1e-3)) * this.speed / G * 0.5, -1.35, 1.35) - this.bank) * Math.min(1, dt * 3);
    this.velocity.copy(direction).multiplyScalar(this.speed);
    position.addScaledVector(this.velocity, dt);
    this.mesh.quaternion.setFromRotationMatrix(look.lookAt(ORIGIN, direction, Y));
    this.mesh.rotateZ(-this.bank);
  }
}

export class Weapons {
  constructor({ world, effects, heightfield, sound }) {
    Object.assign(this, { world, effects, heightfield, sound, drones: [], missiles: [], rounds: [], flares: [] });
    this.droneGeometry = droneGeometry();
    this.droneMaterial = new THREE.MeshStandardMaterial({ color: 0xb8401e, roughness: 0.45 });
    this.missileGeometry = missileGeometry(3, 0.09, 0.26).translate(0, 0, -1.5);
    this.missileMaterial = new THREE.MeshStandardMaterial({ color: 0xc9cdcf, roughness: 0.4 });
    this.tracers = tracerMesh(effects);
    this.muzzle = new THREE.Vector3(-0.55, -0.55, 4.6 - CG);
    this.rearm();
  }

  rearm() { Object.assign(this, { missilesLeft: MAGAZINE.missiles, roundsLeft: MAGAZINE.rounds, flaresLeft: MAGAZINE.flares, lock: 0, target: null, cooldown: 0, gunClock: 0, shots: 0, hits: 0 }); }

  clear() {
    for (const d of this.drones) d.mesh.removeFromParent();
    for (const m of this.missiles) { m.mesh.removeFromParent(); m.trail.mesh.removeFromParent(); m.trail.geometry.dispose(); }
    this.drones = []; this.missiles = []; this.rounds = []; this.flares = [];
    this.rearm();
  }

  spawn(position, heading, skill) {
    const mesh = new THREE.Mesh(this.droneGeometry, this.droneMaterial);
    this.world.add(mesh);
    this.drones.push(new Drone(mesh, position, heading, skill));
  }

  get threats() { return this.missiles.filter((m) => m.target === 'player'); }

  cycleTarget() {
    if (!this.drones.length) return;
    this.target = this.drones[(this.drones.indexOf(this.target) + 1) % this.drones.length];
    this.lock = 0;
  }

  /** Runs one frame of combat. `player` is the Flight; `events` receives hit, kill and message callbacks. */
  update(dt, time, player, input, events, origin) {
    this.updateSeeker(dt, player);
    if (input.pressed.missile) this.launch(player, events);
    if (input.pressed.flare) this.dropFlares(player);
    if (input.pressed.target) this.cycleTarget();
    this.updateGun(dt, player, input.fire, events);
    for (const drone of this.drones) {
      drone.update(dt, player, this.heightfield);
      this.maybeShootBack(drone, dt, player);
      drone.mesh.position.subVectors(drone.position, origin);
    }
    this.missiles = this.missiles.filter((m) => this.updateMissile(m, dt, time, player, events, origin));
    this.flares = this.flares.filter((f) => (f.age += dt) < 3);
  }

  /** Cosine of the angle off the nose, and distance. */
  aspect(player, drone) {
    a.subVectors(drone.position, player.position);
    const distance = a.length();
    return { distance, cosine: a.divideScalar(distance).dot(b.copy(player.z).negate()) };
  }

  updateSeeker(dt, player) {
    if (!this.target?.alive) {
      this.target = this.drones.reduce((best, d) => (!best || d.position.distanceTo(player.position) < best.position.distanceTo(player.position) ? d : best), null);
      this.lock = 0;
    }
    if (!this.target) return;
    const { distance, cosine } = this.aspect(player, this.target);
    const seen = distance < SEEKER_RANGE && cosine > SEEKER_CONE && this.missilesLeft > 0;
    this.lock = THREE.MathUtils.clamp(this.lock + (seen ? dt / LOCK_TIME : -dt * 2), 0, 1);
  }

  launch(player, events) {
    if (this.missilesLeft <= 0) return events.message('No missiles left');
    if (this.lock < 1) return events.message('No lock');
    const side = this.missilesLeft % 2 ? 4.2 : -4.2;
    const position = new THREE.Vector3(side, -0.2, 2).applyQuaternion(player.quaternion).add(player.position);
    this.addMissile(position, player.velocity, a.copy(player.z).negate(), this.target, 38);
    this.missilesLeft--; this.shots++;
    this.target.evade = 5;
    this.sound.play('launch');
  }

  addMissile(position, velocity, direction, target, agility) {
    const mesh = new THREE.Mesh(this.missileGeometry, this.missileMaterial);
    this.world.add(mesh);
    this.missiles.push({ mesh, target, agility, position, direction: direction.clone(), speed: velocity.length(), age: 0, trail: this.effects.smokeTrail(), closest: Infinity });
  }

  maybeShootBack(drone, dt, player) {
    drone.reload -= dt;
    if (drone.reload > 0 || drone.skill < 0.3) return;
    a.subVectors(player.position, drone.position);
    const distance = a.length();
    if (distance > 1200 && distance < 6000 && a.normalize().dot(drone.direction) > 0.8 && !this.threats.length) {
      this.addMissile(drone.position.clone(), drone.velocity, drone.direction, 'player', 13 + drone.skill * 6);
      drone.reload = 16;
    } else drone.reload = 1;
  }

  dropFlares(player) {
    if (this.flaresLeft <= 0) return;
    this.flaresLeft--;
    this.sound.play('flare');
    for (const side of [-1, 1]) {
      const velocity = new THREE.Vector3(side * 28, -24, 12).applyQuaternion(player.quaternion).addScaledVector(player.velocity, 0.82);
      const position = new THREE.Vector3(side * 0.8, -0.8, 4).applyQuaternion(player.quaternion).add(player.position);
      this.effects.particles.emit({ kind: 2, position, velocity, size: 5, life: 3.4, drag: 0.7, fall: 16, opacity: 1.6 });
      for (let i = 0; i < 7; i++) this.effects.particles.emit({ kind: 0, position, velocity: velocity.clone().multiplyScalar(1 - i * 0.07), size: 0.8, grow: 7, life: 2.4, drag: 0.7, fall: 14, opacity: 0.45 });
    }
    this.flares.push({ age: 0 });
    for (const m of this.threats) if (m.position.distanceTo(player.position) < 3200 && Math.random() < 0.62) m.target = null;
  }

  updateMissile(m, dt, time, player, events, origin) {
    m.age += dt;
    m.speed = Math.max(m.speed + (m.age < 4 ? 210 : -(m.speed ** 2) * 6e-5) * dt, 150);
    const target = m.target === 'player' ? player : m.target?.alive ? m.target : null;
    if (target && m.age > 0.25) {
      intercept(m.position, target.position, target.velocity, m.speed, b).sub(m.position).normalize();
      steer(m.direction, b, (m.agility * G * dt) / m.speed);
      const distance = m.position.distanceTo(target.position);
      if (distance < 14 || (distance > m.closest && m.closest < 24)) return this.detonate(m, target, events, player);
      m.closest = distance;
    }
    m.position.addScaledVector(m.direction, m.speed * dt);
    if (m.age > 14 || m.position.y < this.heightfield.surface(m.position.x, m.position.z)) return this.detonate(m, null, events, player);
    m.mesh.position.subVectors(m.position, origin);
    m.mesh.quaternion.setFromUnitVectors(FORWARD, m.direction);
    a.copy(m.position).addScaledVector(m.direction, -1.6);
    if (m.age < 4.2) {
      m.trail.push(a, 1, time);
      this.effects.particles.emit({ kind: 2, position: a, size: 2.6, life: 0.05, opacity: 1.6 });
    } else m.trail.push(a, 0.12, time);
    m.trail.update(origin, time);
    return true;
  }

  detonate(m, target, events, player) {
    this.effects.particles.explode(m.position, target ? 0.8 : 0.45);
    this.sound.boom(m.position.distanceTo(player.position));
    m.mesh.removeFromParent();
    m.trail.mesh.removeFromParent(); m.trail.geometry.dispose();
    if (target === player) events.playerHit();
    else if (target) { this.hits++; this.destroy(target, events, player); }
    return false;
  }

  destroy(drone, events, player) {
    drone.alive = false;
    drone.mesh.removeFromParent();
    this.drones = this.drones.filter((d) => d !== drone);
    this.effects.particles.explode(drone.position, 1.5);
    for (let i = 0; i < 22; i++) this.effects.particles.emit({ kind: i % 3 ? 0 : 1, position: drone.position, velocity: drone.velocity.clone().multiplyScalar(0.3 + Math.random() * 0.7), size: 3, grow: 20, life: 3 + Math.random() * 3, drag: 0.8, fall: 12, opacity: 0.8 });
    this.sound.boom(drone.position.distanceTo(player.position));
    events.kill();
  }

  updateGun(dt, player, firing, events) {
    this.gunClock = Math.max(this.gunClock - dt, -FIRE_INTERVAL);
    this.firing = firing && this.roundsLeft > 0;
    while (this.firing && this.gunClock <= 0 && this.roundsLeft > 0) {
      const position = this.muzzle.clone().applyQuaternion(player.quaternion).add(player.position);
      const velocity = b.copy(player.z).negate().add(a.randomDirection().multiplyScalar(0.0022)).multiplyScalar(MUZZLE_SPEED).add(player.velocity).clone();
      this.rounds.push({ position, velocity, age: 0 });
      this.roundsLeft--; this.gunClock += FIRE_INTERVAL;
      this.effects.particles.emit({ kind: 2, position: position.clone().addScaledVector(player.z, -1.5), velocity: player.velocity, size: 1.7, life: 0.04, drag: 0, opacity: 0.8 });
    }
    this.rounds = this.rounds.filter((r) => {
      const from = a.copy(r.position);
      r.velocity.y -= G * dt; r.position.addScaledVector(r.velocity, dt); r.age += dt;
      for (const drone of this.drones) {
        const path = b.subVectors(r.position, from), t = THREE.MathUtils.clamp(c.subVectors(drone.position, from).dot(path) / path.lengthSq(), 0, 1);
        if (c.copy(from).addScaledVector(path, t).distanceTo(drone.position) < 7.5) {
          this.effects.particles.emit({ kind: 2, position: c, velocity: drone.velocity, size: 5, life: 0.2, drag: 0 });
          if (--drone.health <= 0) this.destroy(drone, events, player);
          return false;
        }
      }
      if (r.position.y < this.heightfield.surface(r.position.x, r.position.z)) {
        this.effects.particles.emit({ kind: 0, position: r.position, size: 1.5, grow: 7, life: 0.9, opacity: 0.7 });
        return false;
      }
      return r.age < ROUND_LIFE;
    });
  }

  /** Gun aiming point for the current target, in world space, or null when out of range. */
  pipper(player, out) {
    if (!this.target?.alive || this.target.position.distanceTo(player.position) > 1500) return null;
    const relative = a.subVectors(this.target.velocity, player.velocity);
    return intercept(player.position, this.target.position, relative.clone(), MUZZLE_SPEED, out);
  }

  drawTracers(origin) {
    const position = this.tracers.geometry.attributes.place, heading = this.tracers.geometry.attributes.heading;
    let n = 0;
    this.rounds.forEach((r, i) => {
      if (i % 3 || n >= 100) return;
      position.setXYZ(n, r.position.x - origin.x, r.position.y - origin.y, r.position.z - origin.z);
      b.copy(r.velocity).normalize(); heading.setXYZ(n++, b.x, b.y, b.z);
    });
    position.needsUpdate = heading.needsUpdate = true;
    this.tracers.geometry.instanceCount = n;
  }
}

/** A small swept-wing target drone with twin fins, painted safety orange. */
function droneGeometry() {
  const wing = surface([[0.3, CG - 1.2, CG + 2.2, 0, 0.06], [2.9, CG + 1.5, CG + 2.6, 0.05, 0.05]]), tail = surface([[0.1, CG + 2.0, CG + 3.3, 0, 0.07], [1.3, CG + 2.9, CG + 3.6, 0, 0.06]], { vertical: true });
  const parts = [turned([[-3.6, 0.01], [-3.0, 0.24], [-1.6, 0.42], [1.8, 0.44], [3.4, 0.26]], 24), wing, mirrored(wing)];
  for (const s of [-1, 1]) parts.push(tail.clone().rotateZ(-s * 0.45).translate(s * 0.25, 0.1, 0));
  return mergeGeometries(parts).scale(1.7, 1.7, 1.7);
}

function tracerMesh(effects) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]), 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
  for (const name of ['place', 'heading']) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(300), 3).setUsage(THREE.DynamicDrawUsage));
  g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  const material = effects.lineMaterial(0xffb25a, 26);
  material.vertexShader = material.vertexShader.slice(0, material.vertexShader.indexOf('uniform mat4 modelMatrix')) + `
    uniform mat4 viewMatrix, projectionMatrix; in vec2 position; in vec3 place; in vec3 heading; out vec3 vRel; out vec2 vEdge;
    void main() { vec3 p = place - heading * position.y * 16.0, side = normalize(cross(heading, p)); vRel = p + side * position.x * (0.05 + length(p) * 0.0012);
      vEdge = vec2(position.x, position.y); gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0); }`;
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; mesh.renderOrder = 6;
  effects.scene.add(mesh);
  return mesh;
}
