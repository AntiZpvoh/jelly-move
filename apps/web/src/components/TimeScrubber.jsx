import { useEffect, useRef, useState } from 'react';

/* ══ Time scrubber ════════════════════════════════════════
   A time over a ruler. Drag the ruler under the centre mark and
   the time runs with it; fling it and it coasts, then settles on
   the nearest step.

   ── ONE SPRING FOR THE THROW AND THE SNAP ───────────────
   On release the landing is decided at once: where the ruler
   would coast to at the speed it was let go, rounded to the
   nearest step. Then one spring carries it there, starting with
   the hand's own velocity — so a flick coasts and a slow
   release just settles, and there is no seam between "gliding"
   and "snapping" because they are the same motion.

   ── A DIAL SEEN FROM THE FRONT ──────────────────────────
   Ticks at the centre stand tall and dark and fall away toward
   the edges, in height and in ink, which is what makes a flat
   strip read as the face of a wheel. Only the ticks near the
   window are drawn at all, so a day of them costs thirty. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const W = 300;
/* px per minute along the ruler */
const PX = 2;
const HALF = (W - 36) / 2;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ── a digit that rolls, through a window that fades ────────
   A strip of 0–9 slides to the digit, as it did first — but the
   window it slides through is taller than the line and fades to
   nothing at its top and bottom instead of clipping. Each digit
   sits in a cell with room above and below it, so at rest the
   neighbours are wholly outside the window, and on the move a
   digit leaves and arrives through the fade rather than being
   sliced by an edge. It smears a little while it rolls: a short
   blur restarted on every change, two names taken in turn
   because re-applying the same one does not replay. */
function Digit({ d }) {
  const prev = useRef(d);
  const flip = useRef(null);
  if (prev.current !== d) {
    prev.current = d;
    flip.current = !flip.current;
  }
  return (
    <span className="tms-col">
      <span
        className="tms-strip"
        data-flip={flip.current === null ? undefined : flip.current ? 'a' : 'b'}
        style={{ transform: `translateY(${-Number(d) * 1.5}em)` }}
      >
        {'0123456789'.split('').map((n) => <span key={n}>{n}</span>)}
      </span>
    </span>
  );
}

export function TimeScrubber({
  /* what it settles on */
  step = 10,
  /* how far a fling carries, 0..100 */
  momentum = 50,
  corner = 20,
  min = 0,
  max = 350,
  value,
  onChange,
  label = 'Spacing',
  unit = 'ms',
} = {}) {
  const still = stillness();
  const start = clamp(value ?? min, min, max);
  const [pos, setPos] = useState(start);
  const p = useRef({ x: start, v: 0, to: start });
  const raf = useRef(0);
  const moving = useRef(false);
  const knobs = useRef({ step: Number(step) || 10, momentum, min, max });
  knobs.current = { step: Number(step) || 10, momentum, min, max };
  const ruler = useRef(null);
  const drag = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastStep = useRef(Math.floor(start / (Number(step) || 10)));

  /* a tick under the thumb for every step crossed */
  const hear = (x) => {
    const s = knobs.current.step;
    const k = Math.floor(x / s);
    if (k === lastStep.current) return;
    lastStep.current = k;
  };

  const set = (x) => {
    p.current.x = x;
    hear(x);
    setPos(x);
  };

  const run = () => {
    if (raf.current) return;
    let prev = 0;
    const tick = (t) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
      prev = t;
      const c = p.current;
      /* near-critical: glides in and lands with a hint of give,
         no swing back and no slow creep at the end */
      c.v += ((c.to - c.x) * 0.022 - c.v * 0.26) * dt;
      const x = c.x + c.v * dt;
      if (Math.abs(c.to - x) < 0.01 && Math.abs(c.v) < 0.01) {
        c.v = 0;
        moving.current = false;
        set(c.to);
        onChangeRef.current?.(c.to);
        raf.current = 0;
        return;
      }
      set(x);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => { cancelAnimationFrame(raf.current); raf.current = 0; }, []);

  useEffect(() => {
    if (value === undefined || drag.current || moving.current) return;
    const next = clamp(value, min, max);
    if (Math.abs(p.current.x - next) < 0.01 && Math.abs(p.current.v) < 0.01) return;
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    p.current.v = 0;
    p.current.to = next;
    set(next);
  }, [value, min, max]);

  /* go to a time, by the spring */
  const goTo = (to, v = p.current.v) => {
    const bounds = knobs.current;
    const landed = clamp(to, bounds.min, bounds.max);
    p.current.to = landed;
    p.current.v = v;
    moving.current = true;
    if (still) {
      p.current.v = 0;
      moving.current = false;
      set(landed);
      onChangeRef.current?.(landed);
      return;
    }
    run();
  };

  /* ── the drag ──────────────────────────────────────────── */
  const onDown = (e) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a scripted pointer */ }
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    moving.current = false;
    const k = e.currentTarget.getBoundingClientRect().width / e.currentTarget.offsetWidth || 1;
    drag.current = { x: e.clientX, t: performance.now(), v: 0, k };
    p.current.v = 0;
  };

  const onMove = (e) => {
    const g = drag.current;
    if (!g) return;
    const now = performance.now();
    /* left is later: the ruler moves under a fixed mark */
    const dm = -(e.clientX - g.x) / g.k / PX;
    const dt = Math.max(1, now - g.t) / 16.67;
    g.v = g.v * 0.5 + (dm / dt) * 0.5;
    g.x = e.clientX;
    g.t = now;
    const bounds = knobs.current;
    set(clamp(p.current.x + dm, bounds.min, bounds.max));
  };

  const onUp = (e) => {
    const g = drag.current;
    drag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* never captured */ }
    if (!g) return;
    /* a hand that stopped before letting go threw nothing */
    /* capped, so a flick spins it hours, never days */
    const v = performance.now() - g.t > 80 ? 0 : clamp(g.v, -14, 14);
    const bounds = knobs.current;
    const s = bounds.step;
    const carry = 6 + (clamp(bounds.momentum, 0, 100) / 100) * 30;
    const land = clamp(Math.round((p.current.x + v * carry) / s) * s, bounds.min, bounds.max);
    /* the landing already includes the throw, so the spring starts
       with only part of the hand's speed — the whole of it on top
       would carry it well past the step and swing back */
    goTo(land, v * 0.6);
  };

  /* a trackpad's sideways swipe moves it too — only sideways, so
     scrolling the page past the block is never caught */
  useEffect(() => {
    const el = ruler.current;
    if (!el) return;
    let idle = 0;
    const wheel = (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      const bounds = knobs.current;
      set(clamp(p.current.x + e.deltaX / PX, bounds.min, bounds.max));
      clearTimeout(idle);
      idle = window.setTimeout(() => {
        const s = knobs.current.step;
        goTo(Math.round(p.current.x / s) * s, 0);
      }, 120);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('wheel', wheel); clearTimeout(idle); };
  }, []);

  /* ── the ticks in the window ───────────────────────────── */
  const ticks = [];
  const span = HALF / PX + 10;
  const bounds = knobs.current;
  for (let m = Math.ceil((pos - span) / 5) * 5; m <= pos + span; m += 5) {
    if (m < bounds.min || m > bounds.max) continue;
    const x = (m - pos) * PX;
    const f = clamp(1 - (Math.abs(x) / HALF) ** 2, 0, 1);
    ticks.push({
      m,
      x,
      f,
      kind: m % 60 === 0 ? 'hour' : m % 15 === 0 ? 'quarter' : 'five',
    });
  }

  const shown = String(Math.round(clamp(pos, min, max)));

  return (
    <div className="tms" style={{ '--tms-r': `${Math.max(0, corner)}px` }}>
      <div className="tms-read" aria-live="polite" aria-label={`${shown} ${unit}`}>
        <span className="tms-time">
          {shown.split('').map((c, i) => (
            <Digit key={shown.length - i} d={c} />
          ))}
        </span>
        {unit ? <span className="tms-mer">{unit}</span> : null}
      </div>
      <div
        ref={ruler}
        className="tms-ruler"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={`${shown} ${unit}`}
        aria-valuenow={Math.round(clamp(pos, min, max))}
        aria-valuemin={min}
        aria-valuemax={max}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={(e) => {
          const boundsNow = knobs.current;
          const jump = e.shiftKey ? boundsNow.step * 5 : boundsNow.step;
          let next = null;
          if (e.key === 'ArrowRight') next = Math.round(p.current.to / boundsNow.step) * boundsNow.step + jump;
          if (e.key === 'ArrowLeft') next = Math.round(p.current.to / boundsNow.step) * boundsNow.step - jump;
          if (e.key === 'Home') next = boundsNow.min;
          if (e.key === 'End') next = boundsNow.max;
          if (next === null) return;
          e.preventDefault();
          goTo(next, 0);
        }}
      >
        <div className="tms-track">
          {ticks.map((t) => (
            <span
              key={t.m}
              className="tms-tick"
              data-kind={t.kind}
              style={{
                transform: `translateX(${t.x.toFixed(2)}px) scaleY(${(0.55 + 0.45 * t.f).toFixed(3)})`,
                opacity: 0.18 + 0.82 * t.f,
              }}
            />
          ))}
          {ticks.filter((t) => t.kind === 'hour').map((t) => (
            <span
              key={`l${t.m}`}
              className="tms-hour"
              style={{ transform: `translateX(${t.x.toFixed(2)}px) translateX(-50%)`, opacity: 0.15 + 0.85 * t.f }}
            >
              {t.m}
            </span>
          ))}
        </div>
        <span className="tms-mark" aria-hidden="true" />
      </div>
    </div>
  );
}
