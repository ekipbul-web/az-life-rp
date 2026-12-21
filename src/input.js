// Touch + keyboard input. moveY: +1 = forward (up on stick / W)
export const input = {
  moveX: 0, moveY: 0,
  look: { dx: 0, dy: 0 },
  held: {},        // gas, brake, run ...
  taps: {},        // one-shot presses
  lastLook: 0,
};

export function consume(name) {
  if (input.taps[name]) { input.taps[name] = false; return true; }
  return false;
}
export function tap(name) { input.taps[name] = true; }

const keys = {};
function recomputeKeys() {
  if (joy.id !== null) return;
  const x = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const y = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  input.moveX = x; input.moveY = y;
}
const KEYTAP = { KeyE: 'interact', KeyF: 'enter', KeyH: 'horn', KeyP: 'phone', Enter: 'chat', KeyV: 'emote', Escape: 'back' };

const joy = { id: null, ox: 0, oy: 0 };
let look = { id: null, x: 0, y: 0 };

export function initInput() {
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.repeat) return;
    keys[e.code] = true;
    if (KEYTAP[e.code]) tap(KEYTAP[e.code]);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.held.run = true;
    if (e.code === 'Space') input.held.brake = true;
    recomputeKeys();
  });
  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.held.run = false;
    if (e.code === 'Space') input.held.brake = false;
    recomputeKeys();
  });

  // Floating joystick
  const zone = document.getElementById('joyZone');
  const base = document.getElementById('joyBase');
  const stick = document.getElementById('joyStick');
  const R = 56;

  // Release held controls if Android interrupts the WebView or the app loses focus.
  // This prevents a stuck joystick, run toggle, or keyboard movement after app switching.
  window.addEventListener('blur', () => {
    for (const k of Object.keys(keys)) keys[k] = false;
    input.held = {};
    input.moveX = 0; input.moveY = 0;
    input.runToggle = false;
    input.look.dx = 0; input.look.dy = 0;
    joy.id = null; look.id = null;
    base.style.display = 'none';
    if (stick) stick.style.transform = 'translate(-50%,-50%)';
    document.querySelectorAll('.down').forEach((el) => el.classList.remove('down'));
    document.getElementById('btnRun')?.classList.remove('on');
  });
  zone.addEventListener('pointerdown', (e) => {
    if (joy.id !== null) return;
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY;
    zone.setPointerCapture(e.pointerId);
    base.style.display = 'block';
    base.style.left = e.clientX + 'px'; base.style.top = e.clientY + 'px';
    stick.style.transform = 'translate(-50%,-50%)';
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joy.id) return;
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
    const len = Math.hypot(dx, dy);
    if (len > R) { dx = dx / len * R; dy = dy / len * R; }
    stick.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    let mx = dx / R, my = -dy / R;
    const m = Math.hypot(mx, my);
    if (m < 0.12) { mx = 0; my = 0; }
    input.moveX = mx; input.moveY = my;
  });
  const endJoy = (e) => {
    if (e.pointerId !== joy.id) return;
    joy.id = null; base.style.display = 'none';
    input.moveX = 0; input.moveY = 0; recomputeKeys();
  };
  zone.addEventListener('pointerup', endJoy);
  zone.addEventListener('pointercancel', endJoy);

  // Camera look (right side) + mouse drag
  const lz = document.getElementById('lookZone');
  lz.addEventListener('pointerdown', (e) => {
    if (look.id !== null) return;
    look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY;
    lz.setPointerCapture(e.pointerId);
  });
  lz.addEventListener('pointermove', (e) => {
    if (e.pointerId !== look.id) return;
    input.look.dx += e.clientX - look.x; input.look.dy += e.clientY - look.y;
    look.x = e.clientX; look.y = e.clientY; input.lastLook = performance.now();
  });
  const endLook = (e) => { if (e.pointerId === look.id) look.id = null; };
  lz.addEventListener('pointerup', endLook);
  lz.addEventListener('pointercancel', endLook);

  // Buttons: data-hold="gas|brake|run" , data-tap="interact|enter|..."
  document.querySelectorAll('[data-hold]').forEach((el) => {
    const n = el.dataset.hold;
    el.addEventListener('pointerdown', (e) => { input.held[n] = true; el.classList.add('down'); el.setPointerCapture(e.pointerId); e.preventDefault(); });
    const up = () => { input.held[n] = false; el.classList.remove('down'); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  document.querySelectorAll('[data-tap]').forEach((el) => {
    el.addEventListener('pointerdown', (e) => { tap(el.dataset.tap); el.classList.add('down'); e.preventDefault(); });
    const up = () => el.classList.remove('down');
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up);
  });
  // Run toggle button
  const runBtn = document.getElementById('btnRun');
  if (runBtn) runBtn.addEventListener('pointerdown', (e) => {
    input.runToggle = !input.runToggle; runBtn.classList.toggle('on', input.runToggle); e.preventDefault();
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
}
