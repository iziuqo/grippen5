/** Merges keyboard, mouse, gamepad and touch into one set of controls. */

const HELD = {
  KeyW: 'down', ArrowUp: 'down', KeyS: 'up', ArrowDown: 'up', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'yawLeft', KeyE: 'yawRight', ShiftLeft: 'faster', ShiftRight: 'faster', KeyX: 'slower', KeyB: 'brake', Space: 'fire',
};
const PRESSED = { KeyF: 'missile', KeyG: 'flare', KeyT: 'target', KeyV: 'view', KeyP: 'pause', Escape: 'pause', KeyR: 'restart' };
const PAD = { 0: 'missile', 1: 'flare', 2: 'target', 3: 'view', 9: 'pause' };

const curve = (v) => Math.sign(v) * Math.abs(v) ** 1.6;
const dead = (v, zone = 0.12) => (Math.abs(v) < zone ? 0 : (v - Math.sign(v) * zone) / (1 - zone));

export class Input {
  constructor(canvas, touchRoot, settings) {
    Object.assign(this, { canvas, settings, held: new Set(), pressed: {}, queue: new Set(), stick: { x: 0, y: 0 }, mouse: null, touch: { x: 0, y: 0, throttle: null }, padButtons: [], enabled: false });
    this.touchHeld = new Set();
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => this.release());
    this.bindPointer();
    this.bindTouch(touchRoot);
  }

  release() { this.held.clear(); this.touchHeld.clear(); this.touch.x = this.touch.y = 0; }

  key(event, down) {
    if (event.target.closest?.('input, select, dialog, button') && !this.enabled) return;
    const action = HELD[event.code], press = PRESSED[event.code];
    if (!action && !press) return;
    if (this.enabled) event.preventDefault();
    if (action) this.held[down ? 'add' : 'delete'](action);
    if (press && down && !event.repeat) this.queue.add(press);
  }

  /** Mouse steers when that option is on; dragging always looks around. */
  bindPointer() {
    const { canvas } = this;
    this.drag = { x: 0, y: 0, active: false };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && this.settings.mouse) { if (e.button === 0) this.held.add('fire'); return; }
      this.drag.active = true; canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const box = canvas.getBoundingClientRect();
      if (e.pointerType === 'mouse') this.mouse = { x: ((e.clientX - box.left) / box.width) * 2 - 1, y: ((e.clientY - box.top) / box.height) * 2 - 1 };
      if (this.drag.active) { this.drag.x += e.movementX * 0.005; this.drag.y = Math.max(-1.3, Math.min(1.3, this.drag.y + e.movementY * 0.005)); }
    });
    const end = () => { this.drag.active = false; this.held.delete('fire'); };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  }

  bindTouch(root) {
    const pad = root.querySelector('[data-stick]'), knob = pad.firstElementChild, slider = root.querySelector('[data-throttle]');
    const steer = (e) => {
      const r = pad.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 2 - 1, y = ((e.clientY - r.top) / r.height) * 2 - 1, l = Math.max(1, Math.hypot(x, y));
      this.touch.x = x / l; this.touch.y = y / l;
      knob.style.transform = `translate(${this.touch.x * 42}px, ${this.touch.y * 42}px)`;
    };
    pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); steer(e); });
    pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) steer(e); });
    for (const type of ['pointerup', 'pointercancel']) pad.addEventListener(type, () => { this.touch.x = this.touch.y = 0; knob.style.transform = ''; });
    slider.addEventListener('input', () => { this.touch.throttle = slider.valueAsNumber / 100; });
    this.slider = slider;
    for (const button of root.querySelectorAll('[data-hold]')) {
      button.addEventListener('pointerdown', () => this.touchHeld.add(button.dataset.hold));
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, () => this.touchHeld.delete(button.dataset.hold));
    }
    for (const button of root.querySelectorAll('[data-press]')) button.addEventListener('pointerdown', () => this.queue.add(button.dataset.press));
  }

  gamepad() {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) return null;
    pad.buttons.forEach((b, i) => { if (b.pressed && !this.padButtons[i] && PAD[i]) this.queue.add(PAD[i]); this.padButtons[i] = b.pressed; });
    return { x: curve(dead(pad.axes[0])), y: curve(dead(pad.axes[1])), yaw: dead(pad.axes[2]), throttle: pad.buttons[7].value - pad.buttons[6].value, fire: pad.buttons[5].pressed, brake: pad.buttons[4].pressed };
  }

  /** Reads every device once per frame and writes the flight controls. */
  update(dt, controls) {
    const held = (name) => this.held.has(name) || this.touchHeld.has(name), axis = (minus, plus) => (held(plus) ? 1 : 0) - (held(minus) ? 1 : 0);
    const pad = this.gamepad(), { stick, touch, settings } = this;
    this.pressed = Object.fromEntries([...this.queue].map((name) => [name, true]));
    this.queue.clear();

    /* Keys ramp in and out, so a tap is a nudge and a hold is full deflection. */
    const ramp = (current, wanted) => current + Math.max(-1, Math.min(1, wanted - current)) * (1 - Math.exp(-dt * (wanted ? 6.5 : 11)));
    stick.x = ramp(stick.x, axis('left', 'right')); stick.y = ramp(stick.y, axis('down', 'up'));
    let x = stick.x, y = stick.y * (settings.invert ? -1 : 1);
    const add = (dx, dy) => { x += dx; y += dy * (settings.invert ? -1 : 1); };
    add(curve(touch.x), curve(touch.y));
    if (pad) add(pad.x, pad.y);
    if (settings.mouse && this.mouse && !this.drag.active) add(curve(dead(this.mouse.x * 1.5, 0.06)), curve(dead(this.mouse.y * 1.5, 0.06)));
    controls.roll = Math.max(-1, Math.min(1, x));
    controls.pitch = Math.max(-1, Math.min(1, y));
    controls.yaw = Math.max(-1, Math.min(1, axis('yawLeft', 'yawRight') + (pad?.yaw ?? 0)));
    controls.brake = held('brake') || pad?.brake ? 1 : 0;
    controls.throttle = Math.max(0, Math.min(1, controls.throttle + (axis('slower', 'faster') + (pad?.throttle ?? 0)) * dt * 0.55));
    if (touch.throttle !== null) { controls.throttle = touch.throttle; touch.throttle = null; } else this.slider.value = controls.throttle * 100;
    this.fire = held('fire') || Boolean(pad?.fire);
    if (!this.drag.active) { this.drag.x *= Math.exp(-dt * 5); this.drag.y *= Math.exp(-dt * 5); }
  }
}
