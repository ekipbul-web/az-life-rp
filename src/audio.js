// Tiny WebAudio engine: engine loop, horn, UI blips, ambience.
let ctx = null, master, engOsc, engOsc2, engGain, hornOsc, hornGain, ambGain;
export const audio = { volume: 0.7, ready: false };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = audio.volume; master.connect(ctx.destination);

  engGain = ctx.createGain(); engGain.gain.value = 0; engGain.connect(master);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.connect(engGain);
  engOsc = ctx.createOscillator(); engOsc.type = 'sawtooth'; engOsc.frequency.value = 50; engOsc.connect(lp); engOsc.start();
  engOsc2 = ctx.createOscillator(); engOsc2.type = 'square'; engOsc2.frequency.value = 25; engOsc2.connect(lp); engOsc2.start();

  hornGain = ctx.createGain(); hornGain.gain.value = 0; hornGain.connect(master);
  hornOsc = ctx.createOscillator(); hornOsc.type = 'square'; hornOsc.frequency.value = 420; hornOsc.connect(hornGain); hornOsc.start();
  const h2 = ctx.createOscillator(); h2.type = 'square'; h2.frequency.value = 530; h2.connect(hornGain); h2.start();

  // soft city ambience (filtered noise)
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1);
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400;
  ambGain = ctx.createGain(); ambGain.gain.value = 0.02;
  src.connect(f); f.connect(ambGain); ambGain.connect(master); src.start();
  audio.ready = true;
}
export function setVolume(v) { audio.volume = v; if (master) master.gain.value = v; }
export function engine(on, speedAbs, throttle) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const g = on ? 0.07 + 0.06 * Math.abs(throttle) : 0;
  engGain.gain.setTargetAtTime(g, t, 0.08);
  const gear = Math.min(5, Math.floor(speedAbs / 7));
  const rpm = 38 + (speedAbs - gear * 7) * 5 + gear * 6 + Math.abs(throttle) * 18;
  engOsc.frequency.setTargetAtTime(rpm, t, 0.05);
  engOsc2.frequency.setTargetAtTime(rpm * 0.5, t, 0.05);
}
export function horn(on) { if (ctx) hornGain.gain.setTargetAtTime(on ? 0.12 : 0, ctx.currentTime, 0.02); }
export function blip(freq = 660, dur = 0.08, type = 'sine', vol = 0.12) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq; g.gain.value = vol;
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
  o.connect(g); g.connect(master); o.start(); o.stop(ctx.currentTime + dur);
}
export const sfx = {
  ok: () => { blip(660, 0.08); setTimeout(() => blip(880, 0.1), 80); },
  buy: () => { blip(520, 0.07, 'triangle'); setTimeout(() => blip(780, 0.12, 'triangle'), 70); },
  err: () => blip(180, 0.18, 'sawtooth', 0.08),
  money: () => { blip(1100, 0.06, 'triangle'); setTimeout(() => blip(1500, 0.14, 'triangle'), 60); },
  tap: () => blip(420, 0.04, 'square', 0.05),
};
