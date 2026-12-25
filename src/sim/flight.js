/**
 * Flight dynamics. Forces come from real aerodynamics (lift, drag, thrust and weight for a Gripen E sized jet);
 * attitude goes through a fly-by-wire law that turns stick input into a safe load factor, as the real aircraft does.
 * Body axes: nose -z, right +x, up +y. Units are SI.
 */
import * as THREE from 'three';

const G = 9.81, MASS = 10800, WING_AREA = 31, LIFT_SLOPE = 3.5, INDUCED = 0.15;
const DRY_THRUST = 62000, BURNER_THRUST = 100000;
const MAX_ALPHA = THREE.MathUtils.degToRad(26), MIN_ALPHA = THREE.MathUtils.degToRad(-9);
const MAX_G = 9, MIN_G = -3;
const STEP = 1 / 120;
const { clamp, smoothstep } = THREE.MathUtils;

const airDensity = (h) => 1.225 * Math.exp(-h / 9200);
const speedOfSound = (h) => Math.max(340.3 - h * 0.0041, 295);

export class Flight {
  constructor() {
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.rates = new THREE.Vector3();        // body rates: pitch up, yaw left, roll left (rad/s)
    this.controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0.7, brake: 0 };
    this.x = new THREE.Vector3(); this.y = new THREE.Vector3(); this.z = new THREE.Vector3();
    this.path = new THREE.Vector3(); this.lift = new THREE.Vector3(); this.force = new THREE.Vector3();
    this.turn = new THREE.Quaternion();
    this.reset({ position: new THREE.Vector3(0, 1500, 0), heading: 0, speed: 230 });
  }

  /** @param {{position: THREE.Vector3, heading: number, speed: number}} start heading in radians, 0 = north (-z) */
  reset({ position, heading, speed }) {
    this.position.copy(position);
    this.quaternion.setFromEuler(new THREE.Euler(0, -heading, 0, 'YXZ'));
    this.velocity.set(0, 0, -speed).applyQuaternion(this.quaternion);
    this.rates.set(0, 0, 0);
    this.alpha = 0.03; this.beta = 0; this.load = 1; this.thrust = 0.6; this.burner = 0;
    this.controls.throttle = 0.75;
    this.refresh();
  }

  update(dt) {
    const steps = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < steps; i++) this.step(dt / steps);
    this.refresh();
  }

  step(dt) {
    const { controls, velocity, quaternion, rates, x, y, z, path, lift, force } = this;
    x.set(1, 0, 0).applyQuaternion(quaternion); y.set(0, 1, 0).applyQuaternion(quaternion); z.set(0, 0, 1).applyQuaternion(quaternion);
    const speed = Math.max(velocity.length(), 20), altitude = this.position.y;
    const pressure = 0.5 * airDensity(altitude) * speed * speed, mach = speed / speedOfSound(altitude);
    path.copy(velocity).divideScalar(speed);
    this.alpha = Math.atan2(-path.dot(y), -path.dot(z));
    this.beta = Math.asin(clamp(path.dot(x), -1, 1));

    /* Engine: spools up slowly, lights the burner above 90% throttle. */
    const demand = clamp(controls.throttle / 0.9, 0, 1), wantsBurner = clamp((controls.throttle - 0.9) / 0.1, 0, 1);
    this.thrust += clamp(demand - this.thrust, -0.55 * dt, 0.42 * dt);
    this.burner += clamp((this.thrust > 0.93 ? wantsBurner : 0) - this.burner, -2.5 * dt, 1.6 * dt);
    const thin = (airDensity(altitude) / 1.225) ** 0.72 * (1 + 0.28 * mach * mach * (mach < 1.6 ? 1 : 0.6));
    const thrust = (DRY_THRUST * (0.06 + 0.94 * this.thrust ** 1.4) + (BURNER_THRUST - DRY_THRUST) * this.burner) * thin;

    /* Lift, drag and side force. */
    const a = this.alpha, stall = 1 - 0.75 * smoothstep(Math.abs(a), 0.5, 0.95);
    const cl = LIFT_SLOPE * Math.sin(a) * Math.cos(a) * stall;
    const wave = 0.021 * smoothstep(mach, 0.9, 1.08) - 0.006 * smoothstep(mach, 1.2, 1.9);
    const cd = 0.0185 + wave + INDUCED * cl * cl + 0.055 * controls.brake + 0.9 * this.beta ** 2 + 1.1 * Math.max(Math.abs(a) - 0.45, 0);
    this.load = (pressure * WING_AREA * cl) / (MASS * G);
    lift.crossVectors(x, path).normalize();
    force.set(0, -G * MASS, 0)
      .addScaledVector(z, -thrust)
      .addScaledVector(lift, pressure * WING_AREA * cl)
      .addScaledVector(path, -pressure * WING_AREA * cd)
      .addScaledVector(x, -pressure * WING_AREA * 1.3 * this.beta);
    velocity.addScaledVector(force, dt / MASS);
    this.position.addScaledVector(velocity, dt);

    /* Fly-by-wire. With the stick centred it holds the flight path, including in moderate turns. */
    const level = y.y > 0.42 ? Math.min(1 / y.y, 2.2) : y.y;
    const gCommand = controls.pitch >= 0 ? level + controls.pitch * (MAX_G - level) : level - controls.pitch * (MIN_G - level);
    const alphaCommand = clamp((gCommand * MASS * G) / (pressure * WING_AREA * LIFT_SLOPE), MIN_ALPHA, MAX_ALPHA);
    const pathRate = ((this.load - y.y) * G) / speed;
    const authority = clamp(pressure / 9000, 0.15, 1);
    const pitchRate = clamp(pathRate + 4.6 * (alphaCommand - a), -1.4, 1.4) * Math.min(1, authority * 1.6);
    const rollRate = -controls.roll * 4.6 * authority * (1 - 0.55 * clamp(Math.abs(a) / MAX_ALPHA, 0, 1));
    const yawRate = (G * x.y) / speed - 3.2 * this.beta - controls.yaw * 0.4;
    const quick = 1 - Math.exp(-dt * 9), roll = 1 - Math.exp(-dt * 7);
    rates.x += (pitchRate - rates.x) * quick;
    rates.y += (yawRate - rates.y) * quick;
    rates.z += (rollRate - rates.z) * roll;
    const w = rates.length();
    if (w > 1e-6) quaternion.multiply(this.turn.setFromAxisAngle(force.copy(rates).divideScalar(w), w * dt)).normalize();
  }

  /** Values that the HUD, sound and effects read. */
  refresh() {
    const { x, y, z, quaternion } = this;
    x.set(1, 0, 0).applyQuaternion(quaternion); y.set(0, 1, 0).applyQuaternion(quaternion); z.set(0, 0, 1).applyQuaternion(quaternion);
    this.speed = this.velocity.length();
    this.mach = this.speed / speedOfSound(this.position.y);
    this.heading = (THREE.MathUtils.radToDeg(Math.atan2(-z.x, z.z)) + 360) % 360;
    this.pitch = Math.asin(clamp(-z.y, -1, 1));
    this.roll = Math.atan2(-x.y, y.y);
    this.indicated = this.speed * Math.sqrt(airDensity(this.position.y) / 1.225);
  }
}
