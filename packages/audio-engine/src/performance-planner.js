import { chordForNotes, chordNotes } from './chord-library.js';

const STYLES = new Set(['single-note', 'block-chord', 'strum', 'arpeggio']);

export function buildPlan(mapping) {
  const notes = mapping.direction === 'reverse' ? [...mapping.notes].reverse() : [...mapping.notes];
  const sequential = mapping.style === 'strum' || mapping.style === 'arpeggio';
  const spacing = sequential ? (mapping.intervalMs ?? (mapping.style === 'strum' ? 30 : 150)) / 1000 : 0;
  return notes.map((note, index) => ({
    note,
    offsetSeconds: index * spacing,
    durationSeconds: mapping.durationSeconds,
    velocity: mapping.velocity,
  }));
}

function finite(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function spacingFor(style, value) {
  if (style === 'strum') return finite(value, 10, 80) ? value : 30;
  if (style === 'arpeggio') return finite(value, 50, 350) ? value : 150;
  return undefined;
}

function normalizeStyle(style) {
  if (style === 'block') return 'block-chord';
  return STYLES.has(style) ? style : 'single-note';
}

function guitarChoice(id) {
  if (id === 'soft-synth') return 'soft-synth';
  if (id === 'guitar-nylon') return 'guitar-nylon';
  return 'guitar-acoustic';
}

export function performanceFor(movement) {
  const stored = Array.isArray(movement?.notes)
    ? movement.notes.filter((note) => typeof note === 'string' && note)
    : [];
  const sound = movement?.sound;
  if (sound?.instrumentId && sound?.style) {
    const named = sound.chord ? chordNotes(sound.chord) : null;
    const style = normalizeStyle(sound.style);
    return {
      instrumentId: guitarChoice(sound.instrumentId),
      style,
      notes: named ?? stored,
      direction: sound.direction === 'reverse' ? 'reverse' : 'forward',
      intervalMs: spacingFor(style, sound.intervalMs),
      durationSeconds: finite(sound.durationSeconds, 0.1, 3) ? sound.durationSeconds : 0.8,
      velocity: finite(sound.velocity, 0.05, 0.8) ? sound.velocity : 0.55,
      chord: named ? sound.chord : '',
    };
  }
  return {
    instrumentId: 'guitar-acoustic',
    style: stored.length > 1 ? 'arpeggio' : 'single-note',
    notes: stored,
    direction: 'forward',
    intervalMs: stored.length > 1 ? 150 : undefined,
    durationSeconds: 0.8,
    velocity: 0.55,
    chord: chordForNotes(stored),
  };
}

export function soundFromOutput(output) {
  if (!output || typeof output !== 'object') return undefined;
  if (!output.instrument && !output.style) return undefined;
  return {
    instrumentId: guitarChoice(output.instrument),
    style: output.style === 'block' ? 'block-chord' : (output.style || 'block-chord'),
    ...(output.chord ? { chord: output.chord } : {}),
    direction: output.direction === 'reverse' ? 'reverse' : 'forward',
    ...(typeof output.intervalMs === 'number' ? { intervalMs: output.intervalMs } : {}),
    durationSeconds: output.durationSeconds,
    velocity: output.velocity,
  };
}

export function playbackOptions(movement) {
  const performance = performanceFor(movement);
  return {
    notes: performance.notes,
    options: {
      instrumentId: performance.instrumentId,
      style: performance.style,
      direction: performance.direction,
      intervalMs: performance.intervalMs,
      duration: performance.durationSeconds,
      velocity: performance.velocity,
    },
  };
}

export function applySound(movement, patch) {
  const current = performanceFor(movement);
  const next = {
    ...current,
    ...patch,
    notes: patch.notes ? patch.notes.slice() : current.notes.slice(),
  };
  if (patch.chord) {
    next.notes = chordNotes(patch.chord) ?? next.notes;
    next.chord = patch.chord;
  }
  if (patch.chord === '') next.chord = '';
  if (next.style === 'single-note') {
    next.notes = [next.notes[0] || 'C4'];
    next.chord = '';
    next.direction = 'forward';
  }
  next.intervalMs = spacingFor(next.style, next.intervalMs);
  if (next.style !== 'strum' && next.style !== 'arpeggio') next.direction = 'forward';
  const sound = {
    instrumentId: next.instrumentId,
    style: next.style,
    direction: next.direction,
    durationSeconds: next.durationSeconds,
    velocity: next.velocity,
  };
  if (next.chord) sound.chord = next.chord;
  if (next.intervalMs) sound.intervalMs = next.intervalMs;
  return { ...movement, notes: next.notes, sound };
}
