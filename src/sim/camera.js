/** Camera positions: chase, cockpit, fly-by and the slow orbit behind the menu. */
import * as THREE from 'three';
import { CG } from '../aircraft/geometry.js';

export const VIEWS = ['chase', 'cockpit', 'flyby'];
const EYE = new THREE.Vector3(0, 0.945, 4.42 - CG);

export class CameraRig {
  constructor(reducedMotion) {
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.smooth = new THREE.Quaternion();
    this.view = 'chase'; this.fov = 58; this.shakeScale = reducedMotion ? 0 : 1;
    this.look = { x: 0, y: 0, active: false };
    this.offset = new THREE.Vector3(); this.anchor = new THREE.Vector3(); this.matrix = new THREE.Matrix4();
    this.turn = new THREE.Quaternion(); this.up = new THREE.Vector3(0, 1, 0);
    this.stretch = 0; this.orbit = 2.5;
  }

  /** Jumps to the next view and returns its name. */
  next() { this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]; this.cut(); return this.view; }

  cut() { this.snap = true; this.look.x = this.look.y = 0; }

  update(dt, time, flight, heightfield) {
    if (!this.look.active) { const k = Math.exp(-dt * 5); this.look.x *= k; this.look.y *= k; }
    this[this.view](dt, time, flight, heightfield);
    this.shake(time, flight);
    const jumped = this.snap; this.snap = false;
    return jumped;
  }

  chase(dt, time, flight, heightfield) {
    if (this.snap) this.smooth.copy(flight.quaternion);
    this.smooth.slerp(flight.quaternion, 1 - Math.exp(-dt * 5.5));
    this.stretch += ((flight.burner * 3.2 + THREE.MathUtils.clamp((flight.speed - 230) / 60, -1, 2.5)) - this.stretch) * (1 - Math.exp(-dt * 1.4));
    this.turn.setFromEuler(new THREE.Euler(-this.look.y, -this.look.x, 0, 'YXZ'));
    this.offset.set(0, 3.1, 17.5 + this.stretch).applyQuaternion(this.turn).applyQuaternion(this.smooth);
    this.position.copy(flight.position).add(this.offset);
    this.position.y = Math.max(this.position.y, heightfield.surface(this.position.x, this.position.z) + 3);
    this.anchor.set(0, 1.5, -16).applyQuaternion(this.turn).applyQuaternion(this.smooth).add(flight.position);
    this.aim(this.anchor, this.up.set(0, 1, 0).applyQuaternion(this.smooth));
    this.fov += (58 + flight.burner * 7 + THREE.MathUtils.clamp((flight.speed - 200) / 25, 0, 7) - this.fov) * (1 - Math.exp(-dt * 2));
    this.subject = 18;
  }

  cockpit(dt, time, flight) {
    const nod = THREE.MathUtils.clamp((flight.load - 1) * 0.006, -0.03, 0.05);
    this.position.copy(EYE); this.position.y -= nod;
    this.position.applyQuaternion(flight.quaternion).add(flight.position);
    this.turn.setFromEuler(new THREE.Euler(-this.look.y, -this.look.x, 0, 'YXZ'));
    this.quaternion.copy(flight.quaternion).multiply(this.turn);
    this.fov = 66; this.subject = 2;
  }

  /** Waits ahead of the aircraft and pans as it goes by. */
  flyby(dt, time, flight, heightfield) {
    const distance = this.position.distanceTo(flight.position);
    if (this.snap || distance > 520) {
      this.anchor.copy(flight.velocity).normalize();
      const side = this.offset.crossVectors(this.anchor, this.up.set(0, 1, 0)).normalize().multiplyScalar((Math.random() > 0.5 ? 1 : -1) * (16 + Math.random() * 22));
      this.position.copy(flight.position).addScaledVector(flight.velocity, 1.5).add(side);
      this.position.y += (Math.random() - 0.35) * 16;
      this.position.y = Math.max(this.position.y, heightfield.surface(this.position.x, this.position.z) + 4);
      this.snap = true;
    }
    this.aim(flight.position, this.up.set(0, 1, 0));
    this.fov = THREE.MathUtils.clamp(3400 / Math.max(this.position.distanceTo(flight.position), 30), 9, 62);
    this.subject = distance;
  }

  /** Menu: a slow arc around the aircraft, framed off-centre to leave room for text. */
  menu(dt, time, flight) {
    this.orbit += dt * 0.035;
    const wide = window.innerWidth > 820, r = wide ? 15.5 : 24;
    this.offset.set(Math.cos(this.orbit) * r, 2.0 + Math.sin(this.orbit * 0.7) * 2.2, Math.sin(this.orbit) * r);
    this.position.copy(flight.position).add(this.offset);
    this.aim(flight.position, this.up.set(0, 1, 0));
    this.turn.setFromEuler(new THREE.Euler(wide ? 0.02 : -0.16, wide ? 0.17 : 0, 0, 'YXZ'));
    this.quaternion.multiply(this.turn);
    this.fov = 42; this.subject = r;
  }

  /** After a crash: climbs away from the wreck while circling it. */
  wreck(dt, time, flight, heightfield) {
    this.orbit += dt * 0.12;
    this.position.set(flight.position.x + Math.cos(this.orbit) * 110, 0, flight.position.z + Math.sin(this.orbit) * 110);
    this.position.y = Math.max(heightfield.surface(this.position.x, this.position.z) + 28, flight.position.y + 34);
    this.aim(flight.position, this.up.set(0, 1, 0));
    this.fov = 50; this.subject = 110;
  }

  aim(target, up) { this.quaternion.setFromRotationMatrix(this.matrix.lookAt(this.position, target, up)); }

  shake(time, flight) {
    if (this.view === 'menu' || this.view === 'wreck') return;
    const amount = this.shakeScale * (flight.burner * 0.0011 + THREE.MathUtils.smoothstep(flight.load, 5, 9) * 0.003 + THREE.MathUtils.smoothstep(flight.alpha, 0.3, 0.45) * 0.003
      + Math.exp(-(((flight.mach - 1) / 0.03) ** 2)) * 0.0022) * (this.view === 'flyby' ? 0.4 : 1);
    const wobble = (f, p) => Math.sin(time * f + p) * 0.6 + Math.sin(time * f * 1.73 + p * 2.1) * 0.4;
    this.quaternion.multiply(this.turn.setFromEuler(new THREE.Euler(wobble(71, 0) * amount, wobble(63, 2) * amount, wobble(47, 4) * amount * 0.7)));
  }
}
