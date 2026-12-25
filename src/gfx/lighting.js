/** Lights and reflections for ordinary three.js materials (aircraft, drones, missiles), derived from the same sky. */
import * as THREE from 'three';
import { shader } from './pass.js';
import { shared, uniforms } from './uniforms.js';
import { ATMOSPHERE, SKY_LOOKUP } from './glsl.js';
import { Atmosphere } from './atmosphere.js';

const DOME = {
  vertex: 'uniform mat4 modelViewMatrix, projectionMatrix; in vec3 position; out vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragment: `${ATMOSPHERE}${SKY_LOOKUP}
  uniform vec3 uCam; in vec3 vDir; out vec4 color;
  void main() {
    vec3 d = normalize(vDir), up = skyIrradiance(vec3(0.0, 1.0, 0.0));
    vec3 ground = (up + sunLight(200.0) * max(uSun.y, 0.0)) * vec3(0.055, 0.062, 0.058) / PI;
    vec3 below = mix(sky(vec3(d.x, 0.01, d.z), uCam.y) * 0.8, ground + sky(normalize(vec3(d.x, abs(d.y), d.z)), uCam.y) * 0.05, smoothstep(0.0, 0.22, -d.y));
    color = vec4(d.y > 0.0 ? sky(d, uCam.y) : below, 1.0);
  }`,
};

export class Lighting {
  constructor(renderer, scenes) {
    this.scenes = scenes;
    this.generator = new THREE.PMREMGenerator(renderer);
    this.dome = new THREE.Scene();
    const material = shader({ ...DOME, side: THREE.BackSide, depthWrite: false, uniforms: uniforms(['uSun', 'uHaze', 'uCam', 'tTransmittance', 'tSky', 'tIrradiance']) });
    this.dome.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material));
    this.suns = scenes.map((scene, i) => {
      const sun = new THREE.DirectionalLight(0xffffff, 1);
      if (i === 0) {
        sun.castShadow = true; sun.shadow.normalBias = 0.025; sun.shadow.bias = -0.0004;
        Object.assign(sun.shadow.camera, { left: -9.5, right: 9.5, top: 9.5, bottom: -9.5, near: 1, far: 60 });
      }
      scene.add(sun, sun.target);
      return sun;
    });
    this.color = new THREE.Color();
    this.age = Infinity;
  }

  setShadowSize(size) { const { shadow } = this.suns[0]; shadow.mapSize.set(size, size); shadow.map?.dispose(); shadow.map = null; }

  /** @param {THREE.Vector3} subject aircraft position relative to the camera; @param {number} sunlit 0 to 1 */
  update(dt, altitude, subject, sunlit) {
    Atmosphere.sunColor(altitude, this.color);
    this.suns.forEach((sun, i) => {
      sun.color.copy(this.color); sun.intensity = i === 0 ? sunlit : 1;
      sun.target.position.copy(i === 0 ? subject : ZERO);
      sun.position.copy(sun.target.position).addScaledVector(shared.uSun.value, 30);
    });
    this.age += dt;
    if (this.age > 5) this.refresh();
  }

  /** Re-captures the sky for reflections. */
  refresh() {
    this.age = 0;
    const next = this.generator.fromScene(this.dome, 0, 0.1, 50);
    for (const scene of this.scenes) scene.environment = next.texture;
    this.captured?.dispose();
    this.captured = next;
  }
}

const ZERO = new THREE.Vector3();
