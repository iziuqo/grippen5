/** All sound is synthesised, so there is nothing to download. Starts on the first click, as browsers require. */

export class Sound {
  constructor() { this.volume = 0.7; }

  start() {
    if (this.context) return this.context.resume();
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return undefined;
    const ctx = this.context = new Context();
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -14; limiter.ratio.value = 6;
    this.master.connect(limiter).connect(ctx.destination);
    this.engineBus = ctx.createBiquadFilter(); this.engineBus.type = 'lowpass'; this.engineBus.frequency.value = 16000; this.engineBus.connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = this.noise.getChannelData(0); let brown = 0;
    for (let i = 0; i < data.length; i++) { const w = Math.random() * 2 - 1; brown = (brown + 0.03 * w) / 1.03; data[i] = brown * 2.6 + w * 0.22; }

    this.rumble = this.layer('lowpass', 150, 0.8);
    this.roar = this.layer('bandpass', 620, 0.6);
    this.hiss = this.layer('highpass', 2600, 0.4);
    this.wind = this.layer('bandpass', 1100, 0.5, this.master);
    this.burner = this.layer('lowpass', 420, 1.4);
    this.crackle = ctx.createOscillator(); this.crackle.frequency.value = 31;
    const depth = ctx.createGain(); depth.gain.value = 0.25; this.crackle.connect(depth).connect(this.burner.tremolo.gain); this.crackle.start();
    this.whine = [1, 2.51].map((ratio) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; g.gain.value = 0; o.connect(g).connect(this.engineBus); o.start(); return { o, g, ratio }; });
    this.lockTone = this.tone('square', 900); this.warning = this.tone('square', 1500); this.gun = this.layer('bandpass', 260, 1.2, this.master);
    this.gunPulse = ctx.createOscillator(); this.gunPulse.type = 'square'; this.gunPulse.frequency.value = 28.3; const pulse = ctx.createGain(); pulse.gain.value = 1; this.gunPulse.connect(pulse).connect(this.gun.tremolo.gain); this.gunPulse.start();
    return undefined;
  }

  layer(type, frequency, Q, output = this.engineBus) {
    const ctx = this.context, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), tremolo = ctx.createGain(), gain = ctx.createGain();
    source.buffer = this.noise; source.loop = true; filter.type = type; filter.frequency.value = frequency; filter.Q.value = Q; gain.gain.value = 0;
    source.connect(filter).connect(tremolo).connect(gain).connect(output); source.start(0, Math.random() * 3);
    return { filter, gain, tremolo };
  }

  tone(type, frequency) {
    const o = this.context.createOscillator(), gain = this.context.createGain(), soft = this.context.createBiquadFilter();
    o.type = type; o.frequency.value = frequency; soft.frequency.value = 2400; gain.gain.value = 0; o.connect(soft).connect(gain).connect(this.master); o.start();
    return { o, gain };
  }

  /** Follows the aircraft. `inside` muffles the engine for the cockpit view. */
  update({ flight, view, distance, lock, threat, firing, active, time }) {
    if (!this.context) return;
    const t = this.context.currentTime, set = (param, value, k = 0.06) => param.setTargetAtTime(value, t, k);
    set(this.master.gain, active ? this.volume : 0, 0.15);
    const { thrust, burner, speed } = flight, inside = view === 'cockpit', near = view === 'flyby' ? Math.min(1, 45 / Math.max(distance, 20)) : 1;
    const doppler = view === 'flyby' ? this.doppler ?? 1 : 1;
    set(this.engineBus.frequency, inside ? 750 : view === 'flyby' ? 1200 + 14000 * near : 14000, 0.1);
    set(this.rumble.gain.gain, (0.35 + thrust * 0.6) * near); set(this.rumble.filter.frequency, (90 + thrust * 110) * doppler);
    set(this.roar.gain.gain, (0.05 + thrust ** 2 * 0.42) * near); set(this.roar.filter.frequency, (360 + thrust * 520) * doppler);
    set(this.hiss.gain.gain, thrust * 0.05 * near);
    set(this.burner.gain.gain, burner * 1.15 * near); set(this.burner.filter.frequency, (300 + burner * 260) * doppler);
    for (const { o, g, ratio } of this.whine) { set(o.frequency, (900 + thrust * 1500) * ratio * doppler); set(g.gain, (inside ? 0.02 : 0.009) * near * (1 - burner * 0.6)); }
    set(this.wind.gain.gain, Math.min(1, (speed / 330) ** 2) * (inside ? 0.30 : 0.14) * (1 + Math.max(0, flight.load - 2) * 0.12)); set(this.wind.filter.frequency, 500 + speed * 3);
    set(this.lockTone.gain.gain, lock >= 1 ? 0.035 : lock > 0 && time * 7 % 1 < 0.5 ? 0.02 : 0, 0.008); set(this.lockTone.o.frequency, lock >= 1 ? 1250 : 820, 0.01);
    set(this.warning.gain.gain, threat && time * 9 % 1 < 0.55 ? 0.05 : 0, 0.005);
    set(this.gun.gain.gain, firing ? 0.9 : 0, 0.012);
  }

  play(name) {
    const patterns = { gate: [[880, 0, 0.09], [1318, 0.08, 0.2]], deny: [[230, 0, 0.18], [190, 0.12, 0.25]], click: [[1500, 0, 0.03]], win: [[660, 0, 0.14], [880, 0.12, 0.14], [1175, 0.24, 0.4]] };
    if (name === 'launch') return this.burst(1500, 0.9, 0.7);
    if (name === 'flare') return this.burst(900, 0.25, 0.35);
    if (!this.context) return undefined;
    for (const [frequency, delay, length] of patterns[name] ?? []) {
      const t = this.context.currentTime + delay, { o, gain } = this.tone('sine', frequency);
      gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.16, t + 0.008); gain.gain.exponentialRampToValueAtTime(0.0006, t + length + 0.05);
      o.stop(t + length + 0.1);
    }
    return undefined;
  }

  /** Noise sweep that falls in pitch. */
  burst(frequency, length, level, delay = 0) {
    if (!this.context) return;
    const ctx = this.context, t = ctx.currentTime + delay, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = this.noise; filter.type = 'lowpass'; filter.frequency.setValueAtTime(frequency, t); filter.frequency.exponentialRampToValueAtTime(60, t + length);
    gain.gain.setValueAtTime(level, t); gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    source.connect(filter).connect(gain).connect(this.master); source.start(t, Math.random() * 2); source.stop(t + length);
  }

  /** Explosions arrive late and dull from far away, as they should. */
  boom(distance) { this.burst(Math.max(200, 2400 - distance * 0.5), 1.8, Math.min(2.2, 900 / Math.max(distance, 200)), Math.min(distance / 340, 6)); }
}
