import { useEffect, useRef, useState } from 'react';

/* ══ Wake slider ══════════════════════════════════════════
   A range with no thumb: a row of thin bars, solid up to the
   value and faint after it, with the reading beside them. Drag
   anywhere along it. Drag slowly and the bars simply fill; drag
   fast and every bar the value sweeps past springs up, taller the
   faster you went, and settles back — a wake left behind the hand.

   ── EACH BAR HOLDS A LITTLE ENERGY ──────────────────────
   When the value crosses a bar, that bar takes energy from the
   speed of the drag. Every frame all of it decays at the same
   rate, so the bars crossed longest ago have fallen furthest: the
   tallest ones are always at the hand and the run tails off
   behind it. That falloff IS the wake; nothing draws it.

   ── WRITTEN, NOT RENDERED ───────────────────────────────
   The heights change every frame, so they go straight onto each
   bar's transform from a ref. React renders when the value
   changes, which is what the reading and the colours need, and
   the loop runs only while some bar still has energy. */

const H = 20; // a bar at rest, px
const GAP = 4; // bar pitch minus its width
const BAR = 3;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function WakeSlider({
  /* how many bars make the track */
  bars = 36,
  /* how high the wake rises, 0..100 */
  wake = 60,
  min = 0,
  max = 100,
  step = 1,
  value: valueProp,
  onChange,
  label = 'Value',
  readout,
} = {}) {
  const n = Math.round(clamp(bars, 12, 64));
  const [uncontrolled, setUncontrolled] = useState(min + (max - min) / 2);
  const value = valueProp !== undefined ? valueProp : uncontrolled;
  const span = max - min || 1;
  const track = useRef(null);
  const els = useRef([]);
  const st = useRef({
    energy: new Float32Array(n),
    down: false,
    lastX: 0,
    lastT: 0,
    speed: 0,
    raf: 0,
    at: clamp((value - min) / span, 0, 1), // the value as a fraction, without React in the way
    lastBar: -1,
  });
  const knob = useRef(wake);
  knob.current = wake;

  /* a new bar count is a new row */
  useEffect(() => {
    st.current.energy = new Float32Array(n);
  }, [n]);

  useEffect(() => {
    st.current.at = clamp((value - min) / span, 0, 1);
  }, [value, min, span]);

  const loop = () => {
    const s = st.current;
    if (s.raf) return;
    let prev = performance.now();
    const run = (now) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      let live = false;
      const fall = Math.exp(-dt * 6.5);
      for (let i = 0; i < s.energy.length; i += 1) {
        s.energy[i] *= fall;
        if (s.energy[i] < 0.002) s.energy[i] = 0;
        else live = true;
        const b = els.current[i];
        /* up to 2.6 times as tall at the very top of the knob */
        if (b) b.style.transform = `scaleY(${(1 + s.energy[i] * 1.6).toFixed(3)})`;
      }
      s.raf = live || s.down ? requestAnimationFrame(run) : 0;
    };
    s.raf = requestAnimationFrame(run);
  };

  useEffect(() => () => cancelAnimationFrame(st.current.raf), []);

  /* move the value to a fraction, waking every bar it passes */
  const to = (f, speed) => {
    const s = st.current;
    f = clamp(f, 0, 1);
    const snapped = clamp(min + Math.round(((min + f * span) - min) / step) * step, min, max);
    const next = clamp((snapped - min) / span, 0, 1);
    const from = s.at;
    s.at = next;
    const a = Math.round(from * (n - 1));
    const b = Math.round(next * (n - 1));
    /* how hard: the drag's speed in bars per second, through a
       curve that saturates, scaled by the knob */
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const push = calm ? 0 : (1 - Math.exp(-speed / 900)) * (knob.current / 60);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    for (let i = lo; i <= hi; i += 1) s.energy[i] = Math.max(s.energy[i], push);
    if (b !== s.lastBar) {
      s.lastBar = b;
    }
    if (valueProp === undefined) setUncontrolled(snapped);
    onChange?.(snapped);
    if (!calm) loop();
  };

  const frac = (clientX) => {
    const r = track.current.getBoundingClientRect();
    return (clientX - r.left) / r.width;
  };

  const lit = Math.round(clamp((value - min) / span, 0, 1) * (n - 1));

  return (
    <div className="wks">
      <div
        ref={track}
        className="wks-track"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        style={{ width: n * (BAR + GAP) - GAP, height: H * 2.6 }}
        onPointerDown={(e) => {
          const s = st.current;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a scripted pointer */ }
          s.down = true;
          s.lastX = e.clientX;
          s.lastT = performance.now();
          s.speed = 0;
          to(frac(e.clientX), 0);
        }}
        onPointerMove={(e) => {
          const s = st.current;
          if (!s.down) return;
          const now = performance.now();
          const dt = Math.max(0.008, (now - s.lastT) / 1000);
          /* speed in px per second, smoothed so one jittery frame
             cannot fake a fling */
          const v = Math.abs(e.clientX - s.lastX) / dt;
          s.speed = s.speed * 0.5 + v * 0.5;
          s.lastX = e.clientX;
          s.lastT = now;
          to(frac(e.clientX), s.speed);
        }}
        onPointerUp={(e) => {
          st.current.down = false;
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* never captured */ }
        }}
        onPointerCancel={() => { st.current.down = false; }}
        onKeyDown={(e) => {
          const jump = e.shiftKey ? step * 10 : step;
          let next = null;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = value + jump;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = value - jump;
          if (e.key === 'Home') next = min;
          if (e.key === 'End') next = max;
          if (next === null) return;
          e.preventDefault();
          /* a key press is a small, quick step: a little wake */
          to(clamp((next - min) / span, 0, 1), 600);
        }}
      >
        {Array.from({ length: n }, (_, i) => (
          <span
            key={i}
            ref={(b) => { els.current[i] = b; }}
            className="wks-bar"
            data-on={(value > min && i <= lit) || undefined}
            style={{ height: H }}
          />
        ))}
      </div>
      {readout === null ? null : <span className="wks-value">{readout !== undefined ? readout : value}</span>}
    </div>
  );
}
