/** Small helpers shared by every custom shader: material factory, render targets and fullscreen passes. */
import * as THREE from 'three';

const PRELUDE = `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
#define PI 3.14159265359
#define saturate(x) clamp(x, 0.0, 1.0)
`;

const FULLSCREEN_VERTEX = `
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Creates a GLSL 3 material. Uniform objects are shared by reference, so one write updates every pass. */
export function shader({ vertex = FULLSCREEN_VERTEX, fragment, uniforms = {}, ...options }) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: PRELUDE + vertex,
    fragmentShader: PRELUDE + fragment,
    uniforms,
    ...options,
  });
}

/** A render target without the depth buffer and filtering defaults that passes rarely want. */
export function target(width, height, options = {}) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    ...options,
  });
}

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
const camera = new THREE.Camera();

/** Draws one fragment shader over a whole render target. */
export class FullscreenPass {
  constructor(parameters) {
    this.material = shader({ depthTest: false, depthWrite: false, ...parameters });
    this.mesh = new THREE.Mesh(triangle, this.material);
    this.mesh.frustumCulled = false;
  }

  render(renderer, renderTarget, layer = 0) {
    renderer.setRenderTarget(renderTarget, layer);
    renderer.render(this.mesh, camera);
  }
}
