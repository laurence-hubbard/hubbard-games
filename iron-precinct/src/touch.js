// On-screen twin-stick controls for phones and tablets.
// Left half of the screen: a floating move stick (appears wherever the thumb lands).
// Right half: a floating aim stick that fires while pushed. Buttons: missiles, transform, pause.
// Uses pointer events, so it works on iOS Safari and Android Chrome alike.

const STICK_RADIUS = 60; // px of thumb travel for a full push
const DEAD_ZONE = 0.15;

const $ = (id) => document.getElementById(id);

/** Keep receiving a finger's moves even if it slides off the element (no-op for synthetic events). */
function capture(el, id) {
  try { el.setPointerCapture(id); } catch { /* not a live pointer */ }
}

/** True on devices whose main pointer is a finger (or when forced with ?touch). */
export function isTouchDevice() {
  return new URLSearchParams(location.search).has('touch') ||
    matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;
}

/**
 * Wire the #touch overlay into `input` (adds input.touch = { move, aim, missile }).
 * onTransform / onPause are called when those buttons are tapped.
 */
export function setupTouch(input, { onTransform, onPause }) {
  const t = input.touch = {
    enabled: false,
    move: { x: 0, y: 0 },
    aim: { x: 0, y: 0, active: false },
    missile: false,
  };

  function enable() {
    if (t.enabled) return;
    t.enabled = true;
    document.body.classList.add('touch');
  }
  if (isTouchDevice()) enable();
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') enable(); }, { capture: true });

  stick($('touch-left'), $('touch-left-base'), (x, y) => { t.move.x = x; t.move.y = y; });
  stick($('touch-right'), $('touch-right-base'), (x, y, on) => { t.aim.x = x; t.aim.y = y; t.aim.active = on; });

  hold($('touch-missile'), (on) => { t.missile = on; });
  hold($('touch-transform'), (on) => { if (on) onTransform(); });
  hold($('touch-pause'), (on) => { if (on) onPause(); });

  // A lost window focus shouldn't leave a stick held down.
  addEventListener('blur', () => {
    t.move.x = t.move.y = t.aim.x = t.aim.y = 0;
    t.aim.active = t.missile = false;
  });
  return t;
}

/** A floating thumbstick inside `zone`; report(x, y, active) gets -1..1 per axis (screen axes, y down). */
function stick(zone, base, report) {
  const knob = base.firstElementChild;
  let id = null, ox = 0, oy = 0;

  zone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (id !== null) return;
    id = e.pointerId;
    capture(zone, id);
    const r = zone.getBoundingClientRect();
    ox = e.clientX; oy = e.clientY;
    base.style.left = ox - r.left + 'px';
    base.style.top = oy - r.top + 'px';
    base.classList.add('on');
    knob.style.transform = '';
    report(0, 0, false);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    let dx = e.clientX - ox, dy = e.clientY - oy;
    let d = Math.hypot(dx, dy);
    if (d > STICK_RADIUS) { dx *= STICK_RADIUS / d; dy *= STICK_RADIUS / d; d = STICK_RADIUS; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = d / STICK_RADIUS;
    if (mag < DEAD_ZONE) return report(0, 0, false);
    // Rescale so the push starts from zero just past the dead zone.
    const k = (mag - DEAD_ZONE) / (1 - DEAD_ZONE);
    report((dx / d) * k, (dy / d) * k, true);
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    base.classList.remove('on');
    report(0, 0, false);
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
}

/** A press-and-hold button; set(true) on press, set(false) on release. */
function hold(btn, set) {
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    capture(btn, e.pointerId);
    btn.classList.add('down');
    set(true);
  });
  const up = (e) => { e.stopPropagation(); btn.classList.remove('down'); set(false); };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
}
