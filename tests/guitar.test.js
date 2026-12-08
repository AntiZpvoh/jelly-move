import assert from 'node:assert/strict';
import test from 'node:test';
import { CHORDS, GUITAR_SAMPLES, applySound, buildPlan, performanceFor } from '../src/audio.js';

test('acoustic samples include every open-chord note', () => {
  const notes = new Set(Object.keys(GUITAR_SAMPLES['guitar-acoustic'].urls));
  for (const chord of Object.values(CHORDS)) {
    for (const note of chord) assert.ok(notes.has(note), note);
  }
});

test('open chords keep every guitar string, including repeated pitches', () => {
  assert.deepEqual(CHORDS.C, ['C3', 'E3', 'G3', 'C4', 'E4']);
  assert.deepEqual(CHORDS.G, ['G2', 'B2', 'D3', 'G3', 'B3', 'G4']);
  assert.deepEqual(CHORDS.Am, ['A2', 'E3', 'A3', 'C4', 'E4']);
  assert.deepEqual(CHORDS.Em, ['E2', 'B2', 'E3', 'G3', 'B3', 'E4']);
  assert.deepEqual(CHORDS.D, ['D3', 'A3', 'D4', 'F#4']);
  assert.deepEqual(CHORDS.A, ['A2', 'E3', 'A3', 'C#4', 'E4']);
  assert.deepEqual(CHORDS.E, ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4']);
  assert.deepEqual(CHORDS.A7, ['A2', 'E3', 'G3', 'C#4', 'E4']);
  assert.deepEqual(CHORDS.B7, ['B2', 'D#3', 'A3', 'B3', 'F#4']);
  assert.deepEqual(CHORDS.E7, ['E2', 'B2', 'D3', 'G#3', 'B3', 'E4']);
});

test('a performance plan places block, strum, and arpeggio notes', () => {
  const chord = {
    notes: CHORDS.C,
    durationSeconds: 0.8,
    velocity: 0.55,
  };
  assert.deepEqual(buildPlan({ ...chord, style: 'block-chord' }).map((item) => item.offsetSeconds), [0, 0, 0, 0, 0]);
  assert.deepEqual(
    buildPlan({ ...chord, style: 'strum', intervalMs: 30 }).map((item) => item.offsetSeconds),
    [0, 0.03, 0.06, 0.09, 0.12],
  );
  assert.deepEqual(
    buildPlan({ ...chord, style: 'arpeggio', direction: 'forward', intervalMs: 50 }).map((item) => item.note),
    ['C3', 'E3', 'G3', 'C4', 'E4'],
  );
  assert.deepEqual(
    buildPlan({ ...chord, style: 'arpeggio', direction: 'forward', intervalMs: 50 })
      .map((item) => Math.round(item.offsetSeconds * 1000)),
    [0, 50, 100, 150, 200],
  );
  assert.deepEqual(
    buildPlan({ ...chord, style: 'arpeggio', direction: 'reverse' }).map((item) => item.note),
    ['E4', 'C4', 'G3', 'E3', 'C3'],
  );
  assert.equal(buildPlan({ style: 'single-note', notes: ['C4'], durationSeconds: 0.8, velocity: 0.55 }).length, 1);
});

test('a saved movement without a style stays a steel-string guitar', () => {
  assert.equal(performanceFor({ notes: ['C4'] }).instrumentId, 'guitar-acoustic');
  assert.equal(performanceFor({ notes: ['C4'] }).style, 'single-note');
  assert.equal(performanceFor({ notes: ['C4', 'E4'] }).style, 'arpeggio');
  assert.equal(performanceFor({ notes: ['C4', 'E4'] }).intervalMs, 150);
  assert.equal(performanceFor({
    notes: ['C4'],
    sound: { instrumentId: 'guitar-pluck', style: 'single-note' },
  }).instrumentId, 'guitar-acoustic');
  assert.equal(performanceFor({
    notes: ['E4'],
    sound: { instrumentId: 'guitar-nylon', style: 'single-note' },
  }).instrumentId, 'guitar-nylon');
  const chosen = performanceFor({
    notes: ['E4'],
    sound: { instrumentId: 'soft-synth', style: 'single-note', durationSeconds: 0.35, velocity: 0.55 },
  });
  assert.equal(chosen.instrumentId, 'soft-synth');
  assert.deepEqual(chosen.notes, ['E4']);
});

test('switching to strum drops an arpeggio gap that is too wide to be a strum', () => {
  const arpeggio = {
    notes: ['A2', 'E3', 'A3', 'C4', 'E4'],
    sound: { instrumentId: 'guitar-pluck', style: 'arpeggio', intervalMs: 270, chord: 'Am' },
  };
  assert.equal(performanceFor(applySound(arpeggio, { style: 'strum' })).intervalMs, 30);
  const kept = applySound({
    notes: ['A2', 'E3', 'A3', 'C4', 'E4'],
    sound: { instrumentId: 'guitar-pluck', style: 'arpeggio', intervalMs: 60, chord: 'Am' },
  }, { style: 'strum' });
  assert.equal(kept.sound.intervalMs, 60);
  assert.equal(performanceFor({
    notes: ['C4', 'E4'],
    sound: { instrumentId: 'guitar-pluck', style: 'strum', intervalMs: 270 },
  }).intervalMs, 30);
});
