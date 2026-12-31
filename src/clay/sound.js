// Small tactile clay sounds made from noise and pitch-bent oscillators.
// Nothing sounds until the visitor touches something, and the page has a switch, which is remembered.
const KEY = 'drawing-muted';
const muted = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let ctx = null, on = !muted();
export const soundOn = () => on;
export const setSound = (v) => { on = v; try { localStorage.setItem(KEY, v ? '0' : '1'); } catch { /* private mode, a full quota: the choice holds until the page is left */ } };
const start = () => { if (!on) return null; ctx ??= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); return ctx; };

const vary = (v, rand = Math.random) => v * (0.88 + rand() * 0.24);

function makeNoiseBuffer(c, time, rand = Math.random) {
  const len = Math.max(1, Math.ceil(c.sampleRate * time));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = rand() * 2 - 1;
  return buf;
}

function scheduleBurst(c, t, { from, to, time, tone, gain }, rand = Math.random) {
  const out = c.createGain();
  out.connect(c.destination);
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(gain, t + 0.006);
  out.gain.exponentialRampToValueAtTime(0.0008, t + time);

  const noise = c.createBufferSource();
  noise.buffer = makeNoiseBuffer(c, time, rand);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.Q.value = 3;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + time);
  noise.connect(f).connect(out);
  noise.start(t);

  const o = c.createOscillator();
  const g = c.createGain();
  g.gain.value = 0.7;
  o.frequency.setValueAtTime(tone, t);
  o.frequency.exponentialRampToValueAtTime(tone * 0.45, t + time);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + time);
}

function scheduleBoing(c, t, rand = Math.random) {
  const time = 0.28;
  const base = vary(195, rand);
  const out = c.createGain();
  out.connect(c.destination);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.linearRampToValueAtTime(0.28, t + 0.012);
  out.gain.exponentialRampToValueAtTime(0.0008, t + time);

  const o = c.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(base, t);
  o.frequency.exponentialRampToValueAtTime(base * 2.7, t + 0.065);
  o.frequency.exponentialRampToValueAtTime(base * 1.15, t + 0.14);
  o.frequency.exponentialRampToValueAtTime(base * 1.9, t + 0.2);
  o.frequency.exponentialRampToValueAtTime(base * 0.95, t + time);
  o.connect(out);
  o.start(t);
  o.stop(t + time);

  const sub = c.createOscillator();
  const subG = c.createGain();
  subG.gain.value = 0.38;
  sub.type = 'sine';
  sub.frequency.setValueAtTime(base * 0.5, t);
  sub.frequency.exponentialRampToValueAtTime(base * 1.25, t + 0.08);
  sub.frequency.exponentialRampToValueAtTime(base * 0.55, t + time);
  sub.connect(subG).connect(out);
  sub.start(t);
  sub.stop(t + time);
}

function schedulePop(c, t, rand = Math.random) {
  const time = 0.075;
  const out = c.createGain();
  out.connect(c.destination);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.linearRampToValueAtTime(0.32, t + 0.004);
  out.gain.exponentialRampToValueAtTime(0.0008, t + time);

  const o = c.createOscillator();
  o.type = 'sine';
  const startFreq = vary(920, rand);
  o.frequency.setValueAtTime(startFreq, t);
  o.frequency.exponentialRampToValueAtTime(startFreq * 0.19, t + time);
  o.connect(out);
  o.start(t);
  o.stop(t + time);

  const snapTime = 0.025;
  const noise = c.createBufferSource();
  noise.buffer = makeNoiseBuffer(c, snapTime, rand);
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.setValueAtTime(1400, t);
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.35, t);
  ng.gain.exponentialRampToValueAtTime(0.001, t + snapTime);
  noise.connect(f).connect(ng).connect(out);
  noise.start(t);
}

function scheduleNamedSound(c, name, t, rand = Math.random) {
  if (name === 'thup') {
    scheduleBurst(c, t, { from: 900, to: 140, time: 0.13, tone: vary(150, rand), gain: 0.32 }, rand);
  } else if (name === 'plop') {
    scheduleBurst(c, t, { from: 300, to: 1700, time: 0.09, tone: vary(330, rand), gain: 0.16 }, rand);
  } else if (name === 'squeak') {
    scheduleBurst(c, t, { from: 500, to: 1300, time: 0.16, tone: vary(240, rand), gain: 0.12 }, rand);
  } else if (name === 'boing') {
    scheduleBoing(c, t, rand);
  } else if (name === 'pop') {
    schedulePop(c, t, rand);
  }
}

export const thup = (level = 1) => {
  const c = start(); if (!c) return;
  scheduleBurst(c, c.currentTime, { from: 900, to: 140, time: 0.13, tone: vary(150), gain: 0.32 * level });
};
export const plop = () => {
  const c = start(); if (!c) return;
  scheduleBurst(c, c.currentTime, { from: 300, to: 1700, time: 0.09, tone: vary(330), gain: 0.16 });
};
// clay being stretched: a short rising rub
export const squeak = () => {
  const c = start(); if (!c) return;
  scheduleBurst(c, c.currentTime, { from: 500, to: 1300, time: 0.16, tone: vary(240), gain: 0.12 });
};
// springy pitch-bent triangle/sine bounce
export const boing = () => {
  const c = start(); if (!c) return;
  scheduleBoing(c, c.currentTime);
};
// crisp high clay pop
export const pop = () => {
  const c = start(); if (!c) return;
  schedulePop(c, c.currentTime);
};

export function playFrameSound(name) {
  if (!name || !on) return;
  if (name === 'plop') plop();
  else if (name === 'thup') thup();
  else if (name === 'squeak') squeak();
  else if (name === 'boing') boing();
  else if (name === 'pop') pop();
}

export async function renderOfflineSoundtrack(events, totalSeconds) {
  const OfflineCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OfflineCtx) return null;
  const sampleRate = 48000;
  const frameCount = Math.max(1, Math.ceil((Number(totalSeconds) || 0) * sampleRate));
  const offline = new OfflineCtx(1, frameCount, sampleRate);
  const maxTime = frameCount / sampleRate;

  let seed = 0x51a7c3d1;
  const seededRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  if (Array.isArray(events)) {
    for (const ev of events) {
      if (!ev || !ev.name) continue;
      const t = Math.max(0, Number(ev.timeSec) || 0);
      if (t >= maxTime) continue;
      scheduleNamedSound(offline, ev.name, t, seededRand);
    }
  }

  return offline.startRendering();
}
