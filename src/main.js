/** Starts the game and runs its loop. Each system lives in its own module; this file only wires them together. */
import * as THREE from 'three';
import { QUALITY, TIMES, WEATHER } from './config.js';
import { Pipeline } from './gfx/pipeline.js';
import { Terrain } from './gfx/terrain.js';
import { Forest } from './gfx/forest.js';
import { Effects } from './gfx/effects.js';
import { Lighting } from './gfx/lighting.js';
import { createNoise } from './gfx/noise.js';
import { shared } from './gfx/uniforms.js';
import { Gripen } from './aircraft/gripen.js';
import { CockpitDisplay } from './aircraft/display.js';
import { Heightfield } from './sim/heightfield.js';
import { Flight } from './sim/flight.js';
import { Weapons } from './sim/weapons.js';
import { CameraRig } from './sim/camera.js';
import { createMissions } from './sim/missions.js';
import { ROUTE } from './sim/route.js';
import { Input } from './ui/input.js';
import { Sound } from './ui/audio.js';
import { Hud } from './ui/hud.js';
import { Menu, loadSettings } from './ui/menu.js';

const ASSET_BYTES = 7278414;
const MENU_SPEED = 170;
const HIT_DAMAGE = 0.55;
const $ = (id) => document.getElementById(id);

class Game {
  async start() {
    this.settings = loadSettings();
    this.menu = new Menu(this.settings, {
      onFly: () => this.fly(), onQuit: () => this.quit(), onChange: (name) => this.applySetting(name),
    });
    if (!this.createRenderer()) return;
    let loaded = 0;
    this.heightfield = await Heightfield.load('assets/', (bytes) => { loaded += bytes; this.menu.progress(Math.min(loaded / ASSET_BYTES, 1) * 0.8); });
    this.menu.progress(0.85, 'Painting the aircraft');
    await document.fonts?.ready; await pause();
    this.build();
    this.menu.progress(0.95, 'Warming up the engine');
    await pause();
    this.state = 'menu';
    this.quit();
    this.frame(1 / 60);
    this.menu.progress(1);
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  createRenderer() {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: false, powerPreference: 'high-performance', stencil: false });
    } catch { return this.unsupported('This browser has WebGL 2 turned off, and the game needs it.'); }
    const { extensions } = this.renderer;
    if (!extensions.has('EXT_color_buffer_float') || !extensions.has('OES_texture_float_linear')) return this.unsupported('This graphics chip lacks floating-point textures. Try a newer phone or a computer.');
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    return true;
  }

  unsupported(text) { this.menu.progress(0, text); $('loading-bar').hidden = true; return false; }

  build() {
    const { renderer, heightfield, settings } = this;
    this.quality = this.pickQuality();
    this.pipeline = new Pipeline(renderer, this.quality);
    createNoise(renderer);
    this.terrain = new Terrain(heightfield);
    this.pipeline.world.add(this.terrain.mesh);
    this.plantForest();
    this.lighting = new Lighting(renderer, [this.pipeline.near, this.pipeline.world]);
    this.lighting.setShadowSize(this.quality.shadow);
    this.effects = new Effects(this.pipeline);
    this.gripen = new Gripen();
    this.gripen.setLivery(settings.livery);
    this.display = new CockpitDisplay(heightfield);
    this.gripen.setDisplay(this.display.texture);
    this.pipeline.near.add(this.gripen.group, this.effects.aircraft);
    this.flight = new Flight();
    this.sound = new Sound();
    this.sound.volume = settings.volume / 100;
    this.weapons = new Weapons({ world: this.pipeline.world, effects: this.effects, heightfield, sound: this.sound });
    this.missions = createMissions({ scene: this.pipeline.near, effects: this.effects, heightfield, sound: this.sound, weapons: this.weapons });
    this.rig = new CameraRig(matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.input = new Input($('scene'), $('touch'), settings);
    this.rig.look = this.input.drag;
    this.hud = new Hud($('hud'));
    this.tour = new THREE.CatmullRomCurve3(ROUTE.map(([x, z]) => new THREE.Vector3(x, 820, z)));
    this.tourLength = this.tour.getLength();
    this.time = 0; this.scale = 1; this.slow = 0; this.grey = 0; this.flash = 0;
    this.applyConditions();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'flight') this.pause(); });
    this.resize();
  }

  pickQuality() {
    const choice = this.settings.quality;
    return QUALITY[choice] ?? (matchMedia('(pointer: coarse)').matches ? QUALITY.low : QUALITY.high);
  }

  plantForest() {
    if (this.forest) { this.forest.mesh.removeFromParent(); this.forest.geometry.dispose(); }
    this.forest = new Forest(this.quality.treeChunks);
    this.pipeline.world.add(this.forest.mesh);
  }

  setQuality(quality) {
    if (quality === this.quality) return;
    this.quality = quality;
    this.pipeline.setQuality(quality);
    this.effects.setDepth(this.pipeline.worldTarget.depthTexture);
    this.lighting.setShadowSize(quality.shadow);
    this.plantForest();
  }

  applySetting(name) {
    if (!this.pipeline) return;
    if (name === 'livery') this.gripen.setLivery(this.settings.livery);
    if (name === 'time' || name === 'weather') this.applyConditions();
    if (name === 'quality') { this.scale = 1; this.setQuality(this.pickQuality()); this.resize(); }
    if (name === 'volume') this.sound.volume = this.settings.volume / 100;
  }

  /** Sun, haze and clouds. */
  applyConditions() {
    const time = TIMES[this.settings.time], weather = WEATHER[this.settings.weather];
    this.pipeline.atmosphere.setSun(time);
    this.exposure = time.exposure;
    shared.uCloud.value.set(weather.cover, weather.base, weather.top, shared.uCloud.value.w);
    this.terrain.updateShadow(this.renderer);
    this.relight = true;
    this.pipeline.clouds.reset();
  }

  resize() {
    const { innerWidth: w, innerHeight: h } = window;
    this.pipeline.resize(w, h, this.scale);
    this.hud.resize(w, h);
  }

  /* ---- states: menu, flight, paused, over ---- */

  fly() {
    this.sound.start();
    this.menu.closePanel();
    this.mission = this.missions[this.settings.mission];
    this.armed = this.settings.mission === 'intercept';
    document.body.toggleAttribute('data-armed', this.armed);
    this.missions.run.hide(); this.weapons.clear(); this.effects.clear();
    this.flight.reset(this.mission.begin());
    this.gripen.group.visible = true;
    this.hull = 1; this.grey = 0; this.overTimer = 0;
    this.rig.view = this.playView ?? 'chase'; this.rig.cut();
    this.input.release();
    this.enter('flight');
    $('scene').focus?.();
    if (this.settings.mission !== 'intercept') this.hud.message(MISSION_HINT[this.settings.mission], 4);
  }

  quit() {
    this.missions.run.hide(); this.weapons.clear(); this.effects.clear();
    this.gripen.group.visible = true; this.gripen.setCockpitView(false);
    this.hud.clear();
    this.tourAt = 0.27; this.rig.view = 'menu'; this.rig.cut();
    this.enter('menu');
  }

  enter(state) {
    this.state = state;
    this.input.enabled = state === 'flight';
    this.menu.screen(state === 'menu' ? 'menu' : 'flight');
  }

  pause() {
    this.state = 'paused'; this.input.enabled = false;
    this.menu.panel({ title: 'Paused', button: 'Resume' }, () => { this.input.release(); this.enter('flight'); });
  }

  crash(title, note) {
    if (this.state !== 'flight') return;
    this.effects.particles.explode(this.flight.position, 2.2);
    this.sound.boom(60);
    this.gripen.group.visible = false; this.flash = 0.5;
    this.rig.view = 'wreck'; this.rig.cut();
    this.end({ title, note, button: 'Try again' });
  }

  end(panel) {
    this.state = 'over'; this.input.enabled = false; this.hud.clear(); this.overTimer = 1.7; this.panel = panel;
  }

  /** Callbacks that missions and weapons use to talk back to the game. */
  events = {
    message: (text, seconds) => this.hud.message(text, seconds),
    finish: (result) => {
      this.sound.play('win');
      this.end({ ...result, note: this.menu.record(this.settings.mission, result.score), button: 'Fly again' });
    },
    kill: () => { this.missions.intercept.kills++; this.hud.message('Drone destroyed'); },
    playerHit: () => {
      this.hull -= HIT_DAMAGE; this.flash = 0.35;
      if (this.hull <= 0) this.crash('Shot down', 'Break hard and drop flares as soon as the warning sounds.');
      else this.hud.message('Hit. One more will finish you.', 3);
    },
    hull: () => `${Math.round(Math.max(this.hull, 0) * 100)}%`,
  };

  /* ---- loop ---- */

  tick(now) {
    const elapsed = (now - this.last) / 1000;
    this.last = now;
    this.adapt(elapsed);
    this.frame(Math.min(elapsed, 0.05));
  }

  /** Lowers the resolution, then the preset, while frames take too long; only when graphics are on Auto. */
  adapt(elapsed) {
    if (this.settings.quality !== 'auto' || elapsed > 0.5) return;
    this.average = THREE.MathUtils.lerp(this.average ?? 1 / 60, elapsed, 0.04);
    this.settled = (this.settled ?? 0) + elapsed;
    if (this.settled < 1.6) return;
    if (this.average > 1 / 42) {
      const order = Object.values(QUALITY), below = order[order.indexOf(this.quality) - 1];
      if (this.scale > 0.7) this.scale -= 0.15;
      else if (below) { this.scale = 1; this.setQuality(below); }
      else if (this.scale > 0.45) this.scale -= 0.1;
      else return;
      this.settled = 0; this.average = 1 / 60; this.resize();
    }
  }

  frame(dt) {
    const { flight, rig, pipeline } = this, moving = this.state !== 'paused', step = moving ? dt : 0;
    this.time += step;
    shared.uTime.value = this.time;
    shared.uCloud.value.w = this.time * 9;
    if (this.state === 'menu') this.cruise(dt);
    else if (this.state === 'flight') this.simulate(dt);
    else if (this.state === 'over') this.windDown(dt);

    const cut = rig.update(Math.max(step, 1e-5), this.time, flight, this.heightfield);
    if (cut) pipeline.clouds.reset();
    pipeline.subject = rig.subject;
    pipeline.setView(rig.position, rig.quaternion, rig.fov);
    if (this.armed && this.state !== 'menu') this.weapons.update(step, this.time, flight, this.state === 'flight' ? this.input : IDLE, this.events, rig.position);
    this.place(step);
    pipeline.render();
    if (this.state === 'flight') this.drawHud(dt);
    this.sound.update({ flight, view: rig.view, distance: rig.position.distanceTo(flight.position), lock: this.armed ? this.weapons.lock : 0, threat: this.armed && this.weapons.threats.length > 0,
      firing: this.armed && this.weapons.firing && this.state === 'flight', active: this.state === 'flight' || (this.state === 'over' && this.gripen.group.visible) || this.overTimer > 0, time: this.time });
  }

  /** Behind the menu the aircraft follows the fjord on rails. */
  cruise(dt) {
    const { flight, tour } = this;
    this.tourAt += (dt * MENU_SPEED) / this.tourLength;
    if (this.tourAt > 0.93) { this.tourAt = 0.27; this.rig.cut(); }
    const tangent = tour.getTangentAt(this.tourAt), ahead = tour.getTangentAt(Math.min(this.tourAt + 0.02, 1)), bank = (tangent.x * ahead.z - tangent.z * ahead.x) * 2.2;
    tour.getPointAt(this.tourAt, flight.position);
    flight.velocity.copy(tangent).multiplyScalar(MENU_SPEED);
    flight.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), tangent, new THREE.Vector3(0, 1, 0))).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0, -bank)));
    Object.assign(flight, { burner: 0, thrust: 0.6, load: 1, alpha: 0.05 });
    flight.refresh();
    this.gripen.animate({ pitch: 0.06, roll: 0, yaw: 0 }, 0.6, 0, dt);
  }

  simulate(dt) {
    const { flight, input } = this;
    input.update(dt, flight.controls);
    if (input.pressed.pause) return this.pause();
    if (input.pressed.restart) return this.fly();
    if (input.pressed.view) this.playView = this.rig.next();
    flight.update(dt);
    this.gripen.animate(flight.controls, flight.thrust, flight.burner, dt);
    this.mission.update(dt, flight, this.events);
    const g = THREE.MathUtils.smoothstep(flight.load, 6.5, 9.2);
    this.grey += (g * 0.75 - this.grey) * (1 - Math.exp(-dt * (g > this.grey ? 0.55 : 2)));
    if (flight.position.y < this.heightfield.surface(flight.position.x, flight.position.z) + 1.8) this.crash('Terrain impact', 'Watch the radar altitude, and start pulling earlier.');
    return undefined;
  }

  windDown(dt) {
    if (this.gripen.group.visible) { this.flight.controls.pitch = 0.05; this.flight.controls.roll = 0; this.flight.update(dt); this.gripen.animate(this.flight.controls, 1, this.flight.burner, dt); }
    else this.flight.burner = 0;
    this.grey *= Math.exp(-dt * 3);
    if (this.overTimer > 0 && (this.overTimer -= dt) <= 0) { this.hud.clear(); this.menu.panel(this.panel, () => this.fly()); }
  }

  /** Moves everything into camera-relative space and updates light. */
  place(dt) {
    const { flight, rig, gripen, pipeline } = this, grade = pipeline.grade.material.uniforms;
    gripen.group.position.subVectors(flight.position, rig.position);
    gripen.group.quaternion.copy(flight.quaternion);
    gripen.setCockpitView(rig.view === 'cockpit');
    if (rig.view === 'cockpit') this.display.update(dt, flight, this.armed ? this.weapons.target : null);
    const sunlit = this.heightfield.sunVisibility(flight.position, shared.uSun.value);
    this.sunlit = THREE.MathUtils.lerp(this.sunlit ?? sunlit, sunlit, 1 - Math.exp(-dt * 6));
    this.lighting.update(dt, flight.position.y, gripen.group.position, this.sunlit);
    if (this.relight) { pipeline.atmosphere.update(this.renderer); this.lighting.refresh(); this.relight = false; }
    this.effects.update(dt, this.time, flight, rig.position, this.sunlit);
    this.effects.aircraft.visible = gripen.group.visible;
    if (this.state !== 'menu') this.mission.draw(rig.position);
    this.weapons.drawTracers(rig.position);
    gripen.missiles.forEach((m, i) => { m.visible = !this.armed || this.state === 'menu' || i < this.weapons.missilesLeft; });
    this.terrain.update(rig.position);
    this.forest.update(rig.position, this.heightfield);
    this.flash *= Math.exp(-dt * 7);
    /* The eye opens up in shaded valleys. */
    this.adaptation = THREE.MathUtils.lerp(this.adaptation ?? 1, 1.8 - 0.8 * this.sunlit, 1 - Math.exp(-dt * 0.9));
    grade.uExposure.value = this.exposure * this.adaptation; grade.uGrey.value = this.state === 'menu' ? 0 : this.grey; grade.uFlash.value = this.flash;
  }

  drawHud(dt) {
    const { flight, mission, weapons } = this;
    this.hud.draw({ dt, camera: this.pipeline.camera, origin: this.rig.position, flight, view: this.rig.view, status: mission.status(), markers: mission.markers(), weapons, armed: this.armed, hull: this.armed ? this.hull : null,
      altitudeAboveGround: flight.position.y - this.heightfield.surface(flight.position.x, flight.position.z), time: this.time });
  }
}

const IDLE = { pressed: {}, fire: false };
const MISSION_HINT = { run: 'Follow the green gate. Stay below 350 m.', free: 'Shift for afterburner, V to change view' };
const pause = () => new Promise((resolve) => setTimeout(resolve, 30));

const game = new Game();
/** Handy in the browser console. */
window.game = game;
game.start().catch((error) => {
  console.error(error);
  $('loading-text').textContent = 'The game could not start. Reload the page to try again.';
});
