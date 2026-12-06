// The shared countdown in the toolbar. Everyone sees the clock and the mute toggle; a
// facilitator also gets the controls and can click the time to set a new length.
import { canMutate, isFacilitator } from '../board-state.js';
import { formatClock, parseClock, remainingMs, shouldChime, timerPhase } from '../model/timer.js';

const TICK_MS = 250;
const MUTE_KEY = 'retro.mute';
const CHIME = '/sounds/timer-complete.wav';
const SHOWN_BY = new Set(['welcome', 'board', 'team', 'disconnected']);
const RANGE_ERROR = 'Enter a time from 0:10 to 60:00, like 5:00';
const TOGGLE = {
  start: { icon: '▶', text: 'Start', label: 'Start timer' },
  pause: { icon: '⏸', text: 'Pause', label: 'Pause timer' },
};

const $ = (id) => document.getElementById(id);

function readMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(muted) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Blocked storage: the choice lasts until the tab closes.
  }
}

// Autoplay rules may refuse a sound the page plays by itself; the flashing clock remains.
function chime() {
  new Audio(CHIME).play()?.catch(() => undefined);
}

const dom = () => ({
  root: $('timer'),
  display: $('timer-display'),
  edit: $('timer-edit'),
  form: $('timer-form'),
  input: $('timer-input'),
  error: $('timer-error'),
  controls: $('timer-controls'),
  toggle: $('timer-toggle'),
  toggleIcon: document.querySelector('#timer-toggle .fc-toggle__icon'),
  toggleText: document.querySelector('#timer-toggle .fc-toggle__text'),
  reset: $('timer-reset'),
  add: $('timer-add'),
  mute: $('timer-mute'),
});

class TimerPanel {
  constructor(send) {
    this.send = send;
    this.dom = dom();
    this.state = null;
    this.phase = null;
    this.ticker = 0;
    this.muted = readMuted();
    this.wire();
    this.renderMute();
  }

  wire() {
    const { toggle, reset, add, edit, form, input, mute } = this.dom;
    toggle.addEventListener('click', () => this.toggle());
    reset.addEventListener('click', () => this.control('reset'));
    add.addEventListener('click', () => this.control('add_minute'));
    edit.addEventListener('click', () => this.openForm());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submit();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.closeForm();
    });
    mute.addEventListener('click', () => {
      this.muted = !this.muted;
      writeMuted(this.muted);
      this.renderMute();
    });
  }

  act(action, extra = {}) {
    this.send({ type: 'timer', action, ...extra });
  }

  // A control used while the length form is open closes it, so the clock shows the result.
  control(action) {
    this.closeForm();
    this.act(action);
  }

  // Play with a valid length typed sets it first; anything else in the box is dropped and the
  // timer runs from its set length.
  toggle() {
    if (this.phase === 'running') return this.control('pause');
    const typed = this.dom.form.hidden ? null : parseClock(this.dom.input.value);
    if (typed !== null) this.act('set', { durationMs: typed });
    return this.control('start');
  }

  // A welcome resets the chime history, so a timer that ended while away stays silent.
  update(state, msg) {
    if (!SHOWN_BY.has(msg.type)) return;
    if (msg.type === 'welcome') this.phase = null;
    this.state = state;
    if (!isFacilitator(state)) this.closeForm();
    this.render();
  }

  render() {
    if (!this.state?.board?.timer) return;
    const { timer, clockOffset } = this.state.board;
    const now = Date.now();
    const phase = timerPhase(timer, now, clockOffset);
    if (shouldChime(this.phase, phase) && !this.muted) chime();
    this.phase = phase;
    this.paint(formatClock(remainingMs(timer, now, clockOffset)));
    if (phase === 'running') this.startTicking();
    else this.stopTicking();
  }

  paint(text) {
    const { root, display, edit, controls, toggle, reset, add } = this.dom;
    const facilitator = isFacilitator(this.state);
    const running = this.phase === 'running';
    display.textContent = text;
    edit.textContent = text;
    root.classList.toggle('is-done', this.phase === 'done');
    display.hidden = facilitator;
    edit.hidden = !facilitator || !this.dom.form.hidden;
    controls.hidden = !facilitator;
    this.paintToggle(running ? TOGGLE.pause : TOGGLE.start);
    const offline = !canMutate(this.state);
    [toggle, reset, add, edit].forEach((button) => {
      button.disabled = offline;
    });
  }

  paintToggle({ icon, text, label }) {
    const { toggle, toggleIcon, toggleText } = this.dom;
    toggleIcon.textContent = icon;
    toggleText.textContent = text;
    toggle.setAttribute('aria-label', label);
  }

  // The accessible name stays "Mute the timer chime"; aria-pressed carries the state.
  renderMute() {
    const { mute } = this.dom;
    const tip = this.muted ? 'Unmute the timer chime' : 'Mute the timer chime';
    mute.textContent = this.muted ? '🔕' : '🔔';
    mute.setAttribute('aria-pressed', String(this.muted));
    mute.title = tip;
    mute.dataset.tip = tip;
  }

  openForm() {
    const { form, input, error, edit } = this.dom;
    input.value = formatClock(this.state.board.timer.durationMs);
    error.hidden = true;
    form.hidden = false;
    edit.hidden = true;
    input.focus();
    input.select();
  }

  // Focus returns to the time button when the form had it, so keyboard users stay in the toolbar.
  closeForm() {
    const { form, error, edit } = this.dom;
    if (form.hidden) return;
    const hadFocus = form.contains(document.activeElement);
    form.hidden = true;
    error.hidden = true;
    this.render();
    if (hadFocus && !edit.hidden) edit.focus();
  }

  submit() {
    const durationMs = parseClock(this.dom.input.value);
    if (durationMs === null) {
      this.dom.error.textContent = RANGE_ERROR;
      this.dom.error.hidden = false;
      return;
    }
    this.act('set', { durationMs });
    this.closeForm();
  }

  startTicking() {
    if (!this.ticker) this.ticker = setInterval(() => this.render(), TICK_MS);
  }

  stopTicking() {
    clearInterval(this.ticker);
    this.ticker = 0;
  }
}

export function wireTimer({ send, onBoardState }) {
  const panel = new TimerPanel(send);
  onBoardState((state, msg) => panel.update(state, msg));
  return panel;
}
