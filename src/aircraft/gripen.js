/** Assembles the Gripen E: airframe, moving surfaces, cockpit, stores and nozzle. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { CG, HINGE, LENGTH, curve, grid, invert, mirrored, outward, roundedBox, superellipse, surface, turned } from './geometry.js';
import { LIVERIES, camouflage, detail, marking } from './skin.js';

/* station, centre y, half width, up, down, squareness */
const FUSELAGE = curve([
  [0.0, -0.10, 0.015, 0.015, 0.015, 2], [0.25, -0.095, 0.105, 0.10, 0.10, 2], [0.8, -0.07, 0.235, 0.22, 0.23, 2],
  [1.6, -0.03, 0.375, 0.34, 0.37, 2.05], [2.5, 0.0, 0.48, 0.42, 0.48, 2.15], [3.3, 0.02, 0.56, 0.45, 0.56, 2.4],
  [4.3, 0.03, 0.62, 0.45, 0.63, 2.7], [5.4, 0.05, 0.67, 0.50, 0.68, 2.9], [6.5, 0.07, 0.76, 0.66, 0.72, 3.0],
  [8.0, 0.08, 1.0, 0.70, 0.74, 3.3], [9.6, 0.08, 1.04, 0.66, 0.73, 3.2], [11.2, 0.07, 0.96, 0.62, 0.70, 2.9],
  [12.6, 0.05, 0.79, 0.60, 0.64, 2.4], [13.6, 0.03, 0.62, 0.58, 0.59, 2.1], [14.35, 0.02, 0.545, 0.545, 0.545, 2],
]);

/* station, inner x, outer x, bottom, top, corner radius */
const INTAKE = curve([
  [5.35, 0.76, 1.16, -0.50, 0.36, 0.10], [5.8, 0.74, 1.22, -0.55, 0.42, 0.13], [6.6, 0.55, 1.27, -0.60, 0.47, 0.18],
  [8.0, 0.4, 1.27, -0.60, 0.48, 0.22], [9.6, 0.4, 1.20, -0.56, 0.46, 0.24], [11.2, 0.35, 1.06, -0.48, 0.42, 0.24],
  [12.8, 0.3, 0.82, -0.36, 0.36, 0.2], [13.7, 0.25, 0.55, -0.2, 0.2, 0.12],
]);

/* station, half width, base y, crown y */
const CANOPY = curve([
  [2.62, 0.02, 0.40, 0.41], [2.95, 0.22, 0.405, 0.60], [3.4, 0.345, 0.41, 0.86], [3.9, 0.415, 0.415, 1.05],
  [4.5, 0.435, 0.42, 1.12], [5.2, 0.405, 0.43, 1.08], [5.9, 0.33, 0.45, 0.965], [6.3, 0.27, 0.5, 0.88],
]);

/* station, half width, top y */
const SPINE = curve([[5.75, 0.26, 0.86], [6.3, 0.30, 0.90], [7.5, 0.31, 0.93], [9.5, 0.29, 0.90], [11.5, 0.24, 0.80], [13.2, 0.17, 0.68], [14.2, 0.08, 0.57]]);

/* span, leading edge, trailing edge, height, thickness */
const WING = [
  [0.85, 7.15, 13.18, 0.12, 0.052], [1.2, 7.72, 13.18, 0.12, 0.05], [2.0, 8.86, 13.2, 0.115, 0.046], [2.88, 10.12, 13.22, 0.11, 0.044],
  [2.92, 9.98, 13.22, 0.11, 0.043], [3.6, 10.94, 13.24, 0.105, 0.042], [4.08, 11.62, 13.26, 0.10, 0.04],
];
const CANARD = [[1.08, 5.72, 7.72, 0.42, 0.05], [1.35, 6.02, 7.76, 0.435, 0.046], [2.1, 6.98, 7.98, 0.475, 0.042], [2.62, 7.62, 8.12, 0.50, 0.04]];
const FIN = [[0.6, 9.55, 13.5, 0, 0.05], [0.95, 10.15, 13.56, 0, 0.05], [1.9, 11.35, 13.86, 0, 0.046], [2.85, 12.5, 14.12, 0, 0.044], [2.95, 12.72, 14.13, 0, 0.03]];
const RUDDER = 0.74;

const DEG = Math.PI / 180;

export class Gripen {
  constructor() {
    this.group = new THREE.Group();
    this.animated = {};
    this.paint = [];
    this.camo = { value: null };
    this.belly = { value: new THREE.Color() };
    this.buildAirframe();
    this.buildCockpit();
    this.buildNozzle();
    this.buildStores();
    this.setLivery('grey');
  }

  /** Paint material: camouflage is projected from above, panels come from the part's own UVs. */
  paintMaterial(map, options = {}) {
    const material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, roughness: 0.52, metalness: 0.0, bumpMap: map, bumpScale: 1.1, clearcoat: 0.12, clearcoatRoughness: 0.45, envMapIntensity: 1, ...options,
    });
    material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { tDetail: { value: map }, tCamo: this.camo, uBelly: this.belly });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPart; varying vec3 vPartNormal; varying vec2 vSkin;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = position; vPartNormal = normal; vSkin = uv;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tDetail; uniform sampler2D tCamo; uniform vec3 uBelly; varying vec3 vPart; varying vec3 vPartNormal; varying vec2 vSkin;')
        .replace('#include <map_fragment>', `
          vec4 skin = texture2D(tDetail, vSkin);
          vec3 top = texture2D(tCamo, vec2(vPart.x + sign(vPart.x) * (vPart.y * 0.8), vPart.z) / 16.0 + 0.5).rgb;
          float under = smoothstep(-0.18, -0.42, normalize(vPartNormal).y);
          diffuseColor.rgb = mix(top, uBelly, under) * mix(0.45, 1.0, skin.r);
          float radome = smoothstep(-6.32, -6.35, vPart.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.82, radome);
          float soot = smoothstep(4.6, 6.1, vPart.z) * (1.0 - smoothstep(0.5, 1.4, length(vPart.xy)));
          diffuseColor.rgb *= 1.0 - soot * 0.35;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness + (skin.g - 0.45) * 0.35;')
        /* Only the blue channel of the detail map is relief. */
        .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment.replaceAll(').x', ').b'));
    };
    this.paint.push(material);
    return material;
  }

  add(geometry, material, parent = this.group) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  buildAirframe() {
    const bodySkin = this.paintMaterial(detail(4096, 2048, fuselageLines(), 11));
    const wingSkin = this.paintMaterial(detail(2048, 2048, wingLines(), 23));
    const finSkin = this.paintMaterial(detail(2048, 1024, finLines(), 31));
    const dark = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.9 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x8d9296, roughness: 0.38, metalness: 0.9 });

    /* Fuselage and dorsal spine. */
    this.body = this.add(outward(grid(150, 72, (i, j) => {
      const s = 14.35 * i ** 1.15, [y, w, up, down, n] = FUSELAGE(s), [px, py] = superellipse(j * 2 * Math.PI - Math.PI / 2, w, up, down, n);
      return [px, y + py, s - CG, s / LENGTH, j];
    }, true)), bodySkin);
    this.add(outward(grid(60, 28, (i, j) => {
      const s = 5.75 + 8.45 * i, [w, top] = SPINE(s), a = j * Math.PI, base = 0.3;
      return [Math.cos(a) * (w + 0.22 * (1 - Math.sin(a)) ** 2), base + (top - base) * Math.sin(a) ** 0.72, s - CG, s / LENGTH, 0.42 + j * 0.16];
    })), bodySkin);

    /* Intakes: outer skin, then the duct that falls away into darkness. */
    const intake = outward(grid(70, 56, (i, j) => {
      const s = 5.35 + 8.35 * i, [x0, x1, y0, y1, r] = INTAKE(s), [x, y] = roundedBox(j, x0, x1, y0, y1, r), rake = (1 - i) ** 6 * (0.36 - y) * 0.22;
      return [x, y, s - CG + rake, s / LENGTH, 0.1 + j * 0.8];
    }, true));
    const duct = invert(outward(grid(16, 40, (i, j) => {
      const s = 5.35 + 2.4 * i, lip = 0.028 * Math.min(1, i * 30), [x, y] = roundedBox(j, 0.76 + lip, 1.16 - lip - i * 0.25, -0.5 + lip, 0.36 - lip, 0.09);
      return [x - i * 0.35, y, s - CG + (1 - i) ** 4 * (0.36 - y) * 0.22, 0, 0];
    }, true)));
    const face = new THREE.CircleGeometry(0.36, 24).translate(0.7, -0.07, 7.6 - CG).rotateY(0);
    const vortex = surface([[1.16, 5.6, 6.3, 0.36, 0.02], [1.4, 6.1, 6.35, 0.38, 0.02]]);
    const gap = new THREE.BoxGeometry(0.13, 0.72, 1.3).translate(0.70, -0.06, 6.25 - CG);
    for (const flip of [(g) => g, mirrored]) {
      this.add(flip(intake), bodySkin); this.add(flip(duct), dark); this.add(flip(gap), dark);
      this.add(flip(face), dark); this.add(flip(vortex), wingSkin);
    }

    /* Wings with elevons, all-moving canards, fin with rudder. */
    const clip = (from, to) => WING.filter(([x]) => x > from && x < to);
    const at = (x) => { const i = WING.findIndex((row, k) => k && x <= row[0]), a = WING[i - 1], b = WING[i], t = (x - a[0]) / (b[0] - a[0]); return a.map((v, k) => v + (b[k] - v) * t); };
    const main = surface(WING, { cut: 'front', steps: 4 }), root = surface([at(0.86), at(1.23)], { cut: 'back' });
    const elevonRows = [[at(1.25), ...clip(1.25, 2.55), at(2.55)], [at(2.58), ...clip(2.58, 4.0), at(4.0)]];
    this.animated.elevons = { left: [], right: [] };
    this.animated.canards = {};
    this.wings = [];
    for (const side of ['right', 'left']) {
      const flip = side === 'right' ? (g) => g : mirrored;
      this.wings.push(this.add(flip(main), wingSkin));
      this.add(flip(root), wingSkin);
      for (const rows of elevonRows) {
        const g = surface(rows, { cut: 'back', steps: 3 });
        this.animated.elevons[side].push(this.hinged(flip(g), wingSkin, [0, 0.11, HINGE + 0.02 - CG]));
      }
      this.animated.canards[side] = this.hinged(flip(surface(CANARD, { steps: 4 })), wingSkin, [0, 0.43, 7.05 - CG]);
    }
    this.add(surface(FIN, { vertical: true, to: RUDDER, steps: 4 }), finSkin);
    this.animated.rudder = this.hinged(surface([[1.0, 10.2, 13.57, 0, 0.05], [1.9, 11.35, 13.86, 0, 0.046], [2.6, 12.2, 14.05, 0, 0.044]], { vertical: true, from: RUDDER - 0.012, steps: 4 }), finSkin, [0, 0, 13.0 - CG]);
    this.add(surface([[0.5, 9.4, 13.48, 0, 0.05], [0.99, 10.19, 13.57, 0, 0.05]], { vertical: true, from: RUDDER }), finSkin);
    this.add(surface([[2.6, 12.2, 14.05, 0, 0.044], [2.95, 12.72, 14.13, 0, 0.03]], { vertical: true, from: RUDDER }), finSkin);

    /* Fin-tip fairings, wingtip launchers, probes. */
    const pod = turned([[0, 0.005], [0.12, 0.05], [0.5, 0.075], [1.5, 0.07], [1.75, 0.01]], 20);
    this.add(pod.clone().translate(0, 2.62, 12.35 - CG), finSkin);
    this.add(pod.clone().scale(0.8, 0.8, 0.8).translate(0, 2.1, 12.95 - CG), finSkin);
    for (const x of [4.12, -4.12]) this.add(new THREE.BoxGeometry(0.09, 0.09, 2.35).translate(x, 0.1, 12.0 - CG), wingSkin);
    this.add(new THREE.CylinderGeometry(0.008, 0.018, 0.9, 12).rotateX(-Math.PI / 2).translate(0, -0.1, -0.42 - CG), metal);
    this.add(new THREE.SphereGeometry(0.1, 20, 14).scale(0.9, 0.9, 1.1).translate(0, 0.42, 2.42 - CG), new THREE.MeshPhysicalMaterial({ color: 0x0a0c10, roughness: 0.08, clearcoat: 1 }));
    for (const [x, y, s, r] of [[0, 0.93, 8.0, 0.16], [0, -0.69, 6.6, 0.2], [0, -0.7, 10.4, 0.15]]) {
      const blade = surface([[0, 0, 0.42, 0, 0.1], [r, 0.18, 0.44, 0, 0.08]], { vertical: true });
      if (y < 0) blade.scale(1, -1, 1);
      this.add(y < 0 ? invert(blade).translate(x, y, s) : blade.translate(x, y, s), bodySkin);
    }
  }

  /** Adds a part that rotates about an axis through `pivot`. */
  hinged(geometry, material, pivot) {
    const joint = new THREE.Group();
    joint.position.set(...pivot);
    /* Paint is projected in aircraft space, so the mesh keeps its coordinates and the joint offsets it. */
    const mesh = this.add(geometry, material, joint);
    mesh.position.set(...pivot).negate();
    this.group.add(joint);
    return joint;
  }

  buildCockpit() {
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x2a2416, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.30, specularIntensity: 1, ior: 1.6, envMapIntensity: 1.25, side: THREE.FrontSide, depthWrite: false });
    const frame = new THREE.MeshStandardMaterial({ color: 0x3a3e42, roughness: 0.55 }), dark = new THREE.MeshStandardMaterial({ color: 0x101214, roughness: 0.85 });
    const section = (s, a, grow = 0) => { const [w, base, top] = CANOPY(s); return [Math.cos(a) * (w + grow), base + (top - base + grow) * Math.sin(a) ** 0.9, s - CG]; };
    this.canopy = this.add(outward(grid(56, 40, (i, j) => [...section(2.62 + 3.68 * i, j * Math.PI), i, j])), glass);
    this.canopy.castShadow = false;
    this.canopy.renderOrder = 3;

    /* Frames: windscreen arch, rear arch and the sills. */
    const arch = (s, lean, width) => outward(grid(3, 40, (i, j) => { const a = j * Math.PI, p = section(s + Math.sin(a) * lean, a, i === 0 || i === 1 ? -0.012 : 0.014); return [p[0], p[1], p[2] + (i - 0.5) * width, i, j]; }));
    const sill = (side) => outward(grid(50, 8, (i, j) => { const s = 2.66 + 3.6 * i, [w, base] = CANOPY(s), a = j * Math.PI * 2; return [side * (w + 0.008) + Math.cos(a) * 0.022, base + 0.008 + Math.sin(a) * 0.03, s - CG, i, j]; }, true));
    this.frames = [arch(3.62, 0.26, 0.05), arch(5.86, 0.1, 0.1), sill(1), sill(-1)].map((g) => this.add(g, Object.assign(frame.clone(), { side: THREE.DoubleSide })));

    /* Tub, coaming, seat, pilot and head-up display. */
    const interior = new THREE.Group();
    this.group.add(interior);
    this.interior = interior;
    const box = (w, h, d, x, y, s, material = dark, tilt = 0) => this.add(new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, s - CG), material, interior);
    this.add(outward(grid(24, 12, (i, j) => { const s = 2.75 + 3.3 * i, [w, base] = CANOPY(s); return [(j * 2 - 1) * w * 0.97, base + 0.065 - 0.02 * (j * 2 - 1) ** 2, s - CG, i, j]; })), Object.assign(dark.clone(), { side: THREE.DoubleSide }), interior);
    this.coaming = this.add(outward(grid(12, 16, (i, j) => { const s = 2.95 + 0.72 * i, a = j * Math.PI, w = 0.17 + 0.17 * i; return [Math.cos(a) * w, 0.45 + Math.sin(a) ** 0.7 * (0.05 + 0.13 * i), s - CG, i, j]; })), Object.assign(dark.clone(), { side: THREE.DoubleSide }), interior);
    const combiner = new THREE.MeshPhysicalMaterial({ color: 0x9fd0b0, transparent: true, opacity: 0.045, roughness: 0.02, envMapIntensity: 0.3, side: THREE.DoubleSide, depthWrite: false });
    this.combiner = this.add(new THREE.PlaneGeometry(0.24, 0.2).rotateX(-0.5).translate(0, 0.80, 3.64 - CG), combiner, interior);
    this.combiner.castShadow = false;
    for (const side of [1, -1]) this.add(new THREE.BoxGeometry(0.006, 0.2, 0.012).rotateX(-0.5).translate(side * 0.122, 0.80, 3.64 - CG), dark, interior);
    this.seat = new THREE.Group(); interior.add(this.seat);
    const put = (geometry, colour, roughness = 0.8) => this.add(geometry, new THREE.MeshStandardMaterial({ color: colour, roughness }), this.seat);
    put(new THREE.BoxGeometry(0.4, 0.62, 0.14).rotateX(0.28).translate(0, 0.68, 5.0 - CG), 0x24282b);
    put(new THREE.BoxGeometry(0.26, 0.2, 0.16).rotateX(0.28).translate(0, 0.94, 5.1 - CG), 0x1a1c1e);
    put(new THREE.CapsuleGeometry(0.15, 0.22, 6, 16).scale(1.15, 1, 0.8).rotateX(0.2).translate(0, 0.58, 4.72 - CG), 0x39452f);
    put(new THREE.SphereGeometry(0.128, 28, 20).scale(0.95, 1.05, 1.12).translate(0, 0.90, 4.66 - CG), 0x9aa1a5, 0.35);
    put(new THREE.SphereGeometry(0.122, 28, 16, 0, Math.PI * 2, 1.05, 0.95).rotateY(0).scale(0.98, 1, 1.18).translate(0, 0.90, 4.635 - CG), 0x0c0d10, 0.08);
    put(new THREE.CylinderGeometry(0.04, 0.055, 0.12, 16).rotateX(1.3).translate(0, 0.83, 4.52 - CG), 0x15171a, 0.6);
    this.screen = this.add(new THREE.PlaneGeometry(0.5, 0.2).rotateX(-0.42).translate(0, 0.535, 3.70 - CG), new THREE.MeshBasicMaterial({ color: 0x000000 }), interior);
    this.screen.castShadow = false;
    for (const side of [1, -1]) { box(0.12, 0.09, 1.5, side * 0.33, 0.47, 4.2); box(0.05, 0.03, 0.16, side * 0.32, 0.53, 4.1); }
    box(0.56, 0.025, 0.03, 0, 0.64, 3.66); box(0.025, 0.21, 0.03, 0.265, 0.54, 3.69, dark, -0.42); box(0.025, 0.21, 0.03, -0.265, 0.54, 3.69, dark, -0.42);
  }

  buildNozzle() {
    const metal = new THREE.MeshStandardMaterial({ color: 0x5b534c, roughness: 0.42, metalness: 0.95, side: THREE.DoubleSide });
    const petals = 20, outer = (open) => grid(14, petals * 8, (i, j) => {
      const k = (j * petals) % 1, seam = 1 - 0.035 * Math.max(0, 1 - Math.min(k, 1 - k) * 14);
      const r = THREE.MathUtils.lerp(0.525, open, i ** 1.25) * seam + 0.012 * Math.sin(k * Math.PI);
      const a = j * Math.PI * 2;
      return [Math.cos(a) * r, 0.02 + Math.sin(a) * r, 14.25 + 0.95 * i - CG, i, j];
    }, true);
    this.nozzle = this.add(outward(outer(0.40)), metal);
    this.nozzle.morphAttributes = {};
    this.add(turned([[14.3, 0.53], [14.36, 0.565], [14.42, 0.53]], 64).translate(0, 0.02, -CG), metal);
    this.throat = new THREE.MeshStandardMaterial({ color: 0x120f0d, roughness: 0.9, emissive: 0xff5a1c, emissiveIntensity: 0, side: THREE.BackSide });
    this.add(turned([[13.4, 0.40], [14.2, 0.44], [14.7, 0.36], [15.18, 0.385]], 48).translate(0, 0.02, -CG), this.throat).castShadow = false;
    this.flameHolder = new THREE.MeshBasicMaterial({ color: 0x050302 });
    this.add(new THREE.CircleGeometry(0.40, 40).translate(0, 0.02, 13.75 - CG), this.flameHolder);
    for (let i = 0; i < 3; i++) this.add(new THREE.TorusGeometry(0.1 + i * 0.12, 0.012, 8, 40).translate(0, 0.02, 13.95 - CG), this.throat);
  }

  buildStores() {
    const white = new THREE.MeshStandardMaterial({ color: 0xb9bec0, roughness: 0.4 }), pylon = new THREE.MeshStandardMaterial({ color: 0x737b80, roughness: 0.55 });
    this.missiles = [];
    const mount = (geometry, x, y, s) => { const m = this.add(geometry, white); m.position.set(x, y, s - CG); this.missiles.push(m); };
    const short = missileGeometry(2.94, 0.064, 0.2), long = missileGeometry(3.65, 0.089, 0.26);
    for (const x of [4.23, -4.23]) mount(short, x, 0.1, 10.4);
    for (const x of [2.55, -2.55]) {
      this.add(new THREE.BoxGeometry(0.07, 0.24, 1.9).translate(x, -0.08, 11.3 - CG), pylon);
      mount(long, x, -0.30, 9.5);
    }
    for (const x of [1.68, -1.68]) {
      this.add(new THREE.BoxGeometry(0.07, 0.24, 1.9).translate(x, -0.08, 10.4 - CG), pylon);
      mount(long, x, -0.30, 8.6);
    }
  }

  setLivery(id) {
    const livery = LIVERIES[id];
    this.livery = id;
    this.camo.value?.dispose();
    this.camo.value = camouflage(livery);
    this.belly.value.set(livery.lower);
    this.decals?.forEach((mesh) => { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.map.dispose(); mesh.material.dispose(); });
    this.decals = [];
    const roundel = marking('roundel', livery), number = marking('number', livery), warning = marking('warning', livery);
    const place = (map, x, y, s, rotation, size) => {
      const material = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false, side: THREE.DoubleSide });
      const mesh = this.add(new THREE.PlaneGeometry(size, size).rotateX(rotation[0]).rotateY(rotation[1]), material);
      mesh.position.set(x, y, s - CG); mesh.castShadow = false; this.decals.push(mesh);
    };
    const project = (target, map, position, rotation, size) => {
      const material = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false });
      target.updateMatrixWorld(true);
      const mesh = new THREE.Mesh(new DecalGeometry(target, new THREE.Vector3(...position), new THREE.Euler(...rotation), new THREE.Vector3(size, size, 0.5)), material);
      mesh.receiveShadow = true; this.group.add(mesh); this.decals.push(mesh);
    };
    this.wings.forEach((wing, i) => project(wing, roundel, [i ? -2.5 : 2.5, 0.25, 11.4 - CG], [-Math.PI / 2, 0, 0], 0.85));
    for (const side of [1, -1]) {
      project(this.body, number, [side * 0.55, 0.0, 2.3 - CG], [0, side * Math.PI / 2, 0], 0.5);
      project(this.body, warning, [side * 0.6, -0.05, 4.7 - CG], [0, side * Math.PI / 2, 0], 0.2);
      place(number, side * 0.075, 2.12, 12.75, [0, side * Math.PI / 2], 0.5);
    }
    this.finBand?.removeFromParent();
    const band = surface([[2.66, 12.27, 14.075, 0, 0.0475], [2.8, 12.435, 14.105, 0, 0.0475]], { vertical: true });
    this.finBand = this.add(band, new THREE.MeshStandardMaterial({ color: livery.accent, roughness: 0.5 }));
  }

  /** Shows a live texture on the cockpit display. */
  setDisplay(texture) { this.screen.material.dispose(); this.screen.material = new THREE.MeshBasicMaterial({ map: texture, color: 0x9a9a9a }); }

  /** Cockpit view hides what would block the pilot's eye. */
  setCockpitView(inside) {
    this.seat.visible = !inside;
    this.canopy.material.opacity = inside ? 0.04 : 0.30;
  }

  /**
   * Moves the control surfaces.
   * @param {{pitch: number, roll: number, yaw: number}} stick commands from -1 to 1
   * @param {number} burner afterburner, 0 to 1
   */
  animate({ pitch, roll, yaw }, throttle, burner, dt) {
    const ease = 1 - Math.exp(-dt * 14), turn = (joint, axis, angle) => { joint.rotation[axis] += (angle - joint.rotation[axis]) * ease; };
    for (const side of ['left', 'right']) {
      const sign = side === 'left' ? 1 : -1;
      for (const joint of this.animated.elevons[side]) turn(joint, 'x', (-pitch * 15 + sign * -roll * 14) * DEG);
      turn(this.animated.canards[side], 'x', (pitch * 17 + sign * roll * 4 + 2) * DEG);
    }
    turn(this.animated.rudder, 'y', yaw * 20 * DEG);
    const open = 0.9 + burner * 0.16 - throttle * (1 - burner) * 0.06;
    this.nozzle.scale.set(open, open, 1);
    this.throat.emissiveIntensity = 0.05 * throttle + burner * 26;
    this.flameHolder.color.setRGB(0.05 + throttle * 0.3 + burner * 30, 0.02 + throttle * 0.07 + burner * 13, 0.01 + burner * 6);
  }
}

/** Air-to-air missile with nose at the front of its local z axis. */
export function missileGeometry(length, radius, span) {
  const parts = [turned([[0, 0.004], [length * 0.05, radius * 0.7], [length * 0.12, radius], [length * 0.985, radius], [length, radius * 0.8]], 20)];
  const fin = (s, chord, reach) => { for (let i = 0; i < 4; i++) parts.push(surface([[radius * 0.6, CG + s, CG + s + chord, 0, 0.03], [reach, CG + s + chord * 0.55, CG + s + chord, 0, 0.03]]).rotateZ(Math.PI / 4 + i * Math.PI / 2)); };
  fin(length * 0.86, 0.36, span); fin(length * 0.4, 0.5, span * 0.62);
  return mergeGeometries(parts);
}

/* ---- panel layouts, in each part's UV space ---- */

function fuselageLines() {
  const segments = [], around = [1.85, 2.6, 3.4, 4.6, 5.5, 6.4, 7.3, 8.3, 9.2, 10.2, 11.1, 12.0, 12.9, 13.7];
  for (const s of around) segments.push([s / LENGTH, 0, s / LENGTH, 1]);
  for (const v of [0.12, 0.22, 0.30, 0.40, 0.60, 0.70, 0.78, 0.88]) segments.push([1.85 / LENGTH, v, 13.7 / LENGTH, v]);
  for (let i = 0; i < 40; i++) {
    const s = 2.7 + ((i * 0.618) % 1) * 10.6, v = (i * 0.381) % 1, l = 0.25 + ((i * 0.27) % 1) * 0.6;
    segments.push([s / LENGTH, v, (s + l) / LENGTH, v], [s / LENGTH, v, s / LENGTH, v + 0.05]);
  }
  const hatches = [];
  for (let i = 0; i < 26; i++) hatches.push([(2.8 + ((i * 0.754) % 1) * 10.4) / LENGTH, 0.06 + ((i * 0.569) % 1) * 0.86, 0.012 + ((i * 0.31) % 1) * 0.02, 0.018 + ((i * 0.77) % 1) * 0.025]);
  return { flow: 'x', segments, hatches };
}

function wingLines() {
  const segments = [], v = (s) => s / LENGTH, u = (x) => 0.5 + x / 9;
  for (const k of [1, -1]) {
    for (const x of [1.25, 1.68, 2.1, 2.55, 2.9, 3.35, 3.8]) segments.push([u(k * x), v(6.6), u(k * x), v(13.3)]);
    for (const s of [9.6, 10.6, 11.3, 11.9]) segments.push([u(k * 1), v(s), u(k * 4.1), v(s + 0.35)]);
    segments.push([u(k * 0.9), v(7.62), u(k * 4.1), v(12.02)], [u(k * 1.2), v(7.4), u(k * 2.5), v(7.75)]);
  }
  const hatches = [];
  for (let i = 0; i < 18; i++) hatches.push([u((i % 2 ? 1 : -1.12) * (1.4 + ((i * 0.618) % 1) * 2.1)), v(10.4 + ((i * 0.37) % 1) * 1.6), 0.022, 0.012]);
  return { flow: 'y', segments, hatches };
}

function finLines() {
  const segments = [], u = (s) => s / LENGTH;
  for (const y of [0.95, 1.35, 1.8, 2.25, 2.62]) segments.push([u(9.8), y / 4, u(14.2), y / 4]);
  for (const s of [11.2, 12.0, 12.8]) segments.push([u(s), 0.15, u(s + 1.1), 0.74]);
  return { flow: 'x', segments, hatches: [[u(11.7), 0.3, 0.02, 0.05], [u(12.6), 0.42, 0.02, 0.05]] };
}
