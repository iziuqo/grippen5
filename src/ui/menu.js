/** The HTML side of the game: mission menu, dialogs and saved preferences. */
import { MISSIONS, formatTime } from '../sim/missions.js';
import { QUALITY, TIMES, WEATHER } from '../config.js';
import { LIVERIES } from '../aircraft/skin.js';

const KEY = 'gripen.v1';
const DEFAULTS = { mission: 'run', livery: 'grey', time: 'golden', weather: 'scattered', quality: 'auto', mouse: false, invert: false, volume: 70, best: {} };
const CONTROLS = [['Pitch and roll', 'W A S D or arrows'], ['Rudder', 'Q and E'], ['Throttle, afterburner', 'Shift up, X down'], ['Airbrake', 'B'], ['Cannon', 'Space'], ['Missile', 'F when locked'],
  ['Flares', 'G'], ['Next target', 'T'], ['Change view', 'V'], ['Pause', 'P or Esc'], ['Restart', 'R']];

const $ = (id) => document.getElementById(id);

/** Preferences that survive a reload when the browser allows it. */
export function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; }
}
function save(settings) { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode: play on without saving */ } }

export class Menu {
  /** @param {{onFly: Function, onChange: Function, onResume: Function, onRestart: Function, onQuit: Function}} actions */
  constructor(settings, actions) {
    Object.assign(this, { settings, actions });
    const options = (source) => Object.entries(source).map(([value, { label }]) => [value, label]);
    this.radios('time', options(TIMES)); this.radios('weather', options(WEATHER));
    this.radios('quality', [['auto', 'Auto'], ...options(QUALITY)]);
    this.radios('livery', options(LIVERIES), (value, label) => {
      const [a, b] = LIVERIES[value].swatch; label.style.setProperty('--a', a); label.style.setProperty('--b', b);
      label.title = LIVERIES[value].label; label.lastChild.replaceWith(hidden(LIVERIES[value].label));
    });
    this.radios('mission', options(MISSIONS), (value, label) => {
      const title = document.createElement('strong'), best = document.createElement('small'), brief = document.createElement('span'), text = document.createElement('em');
      title.append(MISSIONS[value].label, best); best.id = `best-${value}`; text.textContent = MISSIONS[value].brief; brief.append(text); label.lastChild.replaceWith(title, brief);
    }, 'missions');
    $('controls-list').append(...rows(CONTROLS));
    for (const name of ['mouse', 'invert']) { const box = $(`set-${name}`); box.checked = settings[name]; box.addEventListener('change', () => this.change(name, box.checked)); }
    $('set-volume').value = settings.volume;
    $('set-volume').addEventListener('input', (e) => this.change('volume', e.target.valueAsNumber));
    $('mission-form').addEventListener('submit', (e) => { e.preventDefault(); actions.onFly(); });
    $('open-controls').addEventListener('click', () => $('controls').showModal());
    $('open-settings').addEventListener('click', () => $('settings').showModal());
    $('result-primary').addEventListener('click', () => { $('result').close(); this.primary(); });
    $('result-menu').addEventListener('click', () => { $('result').close(); actions.onQuit(); });
    $('result').addEventListener('cancel', (e) => { e.preventDefault(); $('result-primary').click(); });
    this.showBest();
  }

  /** Fills a fieldset with radio buttons bound to one setting. */
  radios(name, options, decorate, id = name) {
    for (const [value, text] of options) {
      const label = document.createElement('label'), input = document.createElement('input');
      Object.assign(input, { type: 'radio', name, value, id: `${name}-${value}`, checked: this.settings[name] === value });
      input.addEventListener('change', () => this.change(name, value));
      label.append(input, text); decorate?.(value, label); $(id).append(label);
    }
  }

  change(name, value) { this.settings[name] = value; save(this.settings); this.actions.onChange(name, value); }

  screen(name) { document.body.dataset.screen = name; if (name === 'menu') $('fly').focus({ preventScroll: true }); }

  progress(value, text) { $('loading-bar').value = value; if (text) $('loading-text').textContent = text; }

  showBest() { for (const id of Object.keys(MISSIONS)) $(`best-${id}`).textContent = this.settings.best[id] ? `Best ${formatTime(this.settings.best[id])}` : ''; }

  /** Shows the pause, crash or debrief panel. `primary` runs when its main button is pressed. */
  panel({ title, headline = '', note = '', rows: list = [], button }, primary) {
    this.primary = primary;
    $('result-title').textContent = title; $('result-headline').textContent = headline; $('result-note').textContent = note; $('result-primary').textContent = button;
    $('result-rows').replaceChildren(...rows(list));
    if (!$('result').open) $('result').showModal();
  }

  closePanel() { $('result').close(); }

  /** Records a finished mission and returns the line that compares it with the best. */
  record(mission, score) {
    const best = this.settings.best[mission];
    if (best && best <= score) return `Your best is ${formatTime(best)}.`;
    this.settings.best[mission] = score; save(this.settings); this.showBest();
    return best ? `New personal best, ${formatTime(best - score)} faster.` : 'First time on the board.';
  }
}

function hidden(text) { const s = document.createElement('span'); s.className = 'hidden'; s.textContent = text; return s; }

function rows(list) {
  return list.map(([name, value]) => {
    const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = name; dd.textContent = value; row.append(dt, dd); return row;
  });
}
