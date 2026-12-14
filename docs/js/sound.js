// Tiny synthesized sound effects (no audio files needed)
let ctx;
const enabled = () => localStorage.getItem('sound') !== 'off';
function tone(freq, dur, type = 'sine', gain = 0.15, when = 0) {
  if (!enabled()) return;
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur);
}
export const sound = {
  move: () => tone(520, 0.08, 'triangle'),
  capture: () => { tone(300, 0.1, 'square', 0.08); tone(200, 0.12, 'triangle', 0.12, 0.03); },
  check: () => { tone(880, 0.12, 'sawtooth', 0.06); },
  start: () => { tone(440, 0.12); tone(660, 0.15, 'sine', 0.15, 0.12); },
  end: () => { tone(660, 0.15); tone(440, 0.25, 'sine', 0.15, 0.15); },
  low: () => tone(1200, 0.05, 'square', 0.05),
  forSan(san) { if (san.includes('+') || san.includes('#')) this.check(); else if (san.includes('x')) this.capture(); else this.move(); },
};
sound.ability = () => { [300, 500, 800, 1200].forEach((f, i) => tone(f, 0.12, 'sawtooth', 0.05, i * 0.05)); };
