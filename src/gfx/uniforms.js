/** Uniforms shared by reference between all world shaders. Update `.value` once per frame. */
import * as THREE from 'three';

const value = (v) => ({ value: v });

export const shared = {
  uTime: value(0),
  uCam: value(new THREE.Vector3()),          // camera, x and z wrapped to the world tile
  uSun: value(new THREE.Vector3(0, 1, 0)),   // direction towards the sun
  uHaze: value(1),
  uCloud: value(new THREE.Vector4()),        // cover, base, top, wind offset
  uViewProjection: value(new THREE.Matrix4()),
  uInverseViewProjection: value(new THREE.Matrix4()),
  tTransmittance: value(null),
  tMultiScatter: value(null),
  tSky: value(null),
  tIrradiance: value(null),
  tAerial: value(null),
  tHeight: value(null),
  tSurface: value(null),                     // normal.xz, sky visibility, flow
  tSediment: value(null),
  tShadow: value(null),                      // height below which terrain blocks the sun
  tNoise: value(null),
  tCloudNoise: value(null),
};

/** Picks a subset of the shared uniforms and adds local ones. */
export const uniforms = (names, local = {}) => ({
  ...Object.fromEntries(names.map((name) => [name, shared[name]])),
  ...local,
});
