import assert from 'node:assert/strict';
import test from 'node:test';
import {
  movementSignature,
  parseCalibration,
  parseTemplate,
  splitLegacyActivity,
} from '@jelly-move/activity-core';

function vector(fill = 0) {
  return Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : fill));
}

function legacyActivity(overrides = {}) {
  return {
    id: 'local-1',
    name: 'Seated arm raise',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: 'Raise right hand', notes: ['C4', 'E4'] },
    ],
    samples: [
      { movementId: 'arm', vector: vector(0.2), image: 'data:image/png;base64,abc' },
    ],
    strictness: 'normal',
    volumeDb: -18,
    updatedAt: '2026-11-30T00:00:00.000Z',
    diagnosis: 'not for the template',
    ...overrides,
  };
}

test('a legacy activity splits into a shareable template and private captures', () => {
  const source = legacyActivity({
    samples: [
      { movementId: 'arm', vector: vector(0.2), image: 'data:image/png;base64,abc' },
      { movementId: 'arm', vector: [9.87654321] },
      { movementId: 'arm', vector: [Number.NaN] },
    ],
  });
  const { template, calibration, droppedSamples } = splitLegacyActivity(source, { id: 'cal-1' });
  const drafted = parseTemplate(template, 'draft');
  const published = parseTemplate(template, 'publish');
  const stored = parseCalibration(calibration, ['rest', 'arm']);
  assert.equal(drafted.ok, true, drafted.errors.join(' '));
  assert.match(published.errors[0], /Teach the movements/);
  assert.equal(stored.ok, true, stored.errors.join(' '));
  assert.equal(droppedSamples, 2);
  assert.equal(calibration.samples.length, 1);
  assert.deepEqual(Object.keys(calibration.samples[0]).sort(), ['movementId', 'vector']);
  const shared = JSON.stringify(template);
  assert.equal(shared.includes('diagnosis'), false);
  assert.equal(shared.includes('"samples"'), false);
  assert.equal(shared.includes('"vector"'), false);
  assert.equal(shared.includes('9.87654321'), false);
  assert.equal(shared.includes('base64'), false);
  assert.equal(JSON.stringify(calibration).includes('base64'), false);
  assert.equal(JSON.stringify(calibration).includes('9.87654321'), false);
});

test('dominant seventh chords stay on a shared activity', () => {
  const sevenths = {
    A7: ['A2', 'E3', 'G3', 'C#4', 'E4'],
    B7: ['B2', 'D#3', 'A3', 'B3', 'F#4'],
    E7: ['E2', 'B2', 'D3', 'G#3', 'B3', 'E4'],
  };
  for (const [chord, notes] of Object.entries(sevenths)) {
    const { template } = splitLegacyActivity(legacyActivity({
      movements: [
        { id: 'rest', name: 'Rest', notes: [] },
        {
          id: 'arm',
          name: 'Raise right hand',
          notes,
          sound: { instrumentId: 'guitar-acoustic', style: 'block-chord', chord },
        },
      ],
    }));
    assert.equal(template.movements[1].output.chord, chord);
    assert.deepEqual(template.movements[1].output.notes, notes);
    const drafted = parseTemplate(template, 'draft');
    assert.equal(drafted.ok, true, drafted.errors.join(' '));
  }
});

test('changing only the sound keeps the calibration signature', () => {
  const { template } = splitLegacyActivity(legacyActivity());
  const retuned = structuredClone(template);
  retuned.movements[1].output.notes = ['A3'];
  retuned.audio.volumeDb = -24;
  assert.equal(movementSignature(retuned), movementSignature(template));
  retuned.movements[1].instruction = 'Reach only as far as is comfortable.';
  assert.notEqual(movementSignature(retuned), movementSignature(template));
});

test('a template rejects private fields, bad notes, duplicates, and oversized text', () => {
  const { template } = splitLegacyActivity(legacyActivity());
  assert.equal(parseTemplate({ ...template, samples: [] }).ok, false);
  assert.match(parseTemplate({ ...template, samples: [] }).errors[0], /cannot be shared/);
  assert.match(parseTemplate({ ...template, diagnosis: 'secret' }).errors[0], /cannot be shared/);
  const withVector = structuredClone(template);
  withVector.movements[1].vector = vector();
  assert.match(parseTemplate(withVector).errors[0], /cannot be shared/);

  const badNote = structuredClone(template);
  badNote.movements[1].output.notes = ['H4'];
  assert.match(parseTemplate(badNote).errors[0], /could not be read/);

  const namedTwice = structuredClone(template);
  namedTwice.movements.push({
    ...namedTwice.movements[1],
    id: 'other',
  });
  assert.match(parseTemplate(namedTwice).errors[0], /used twice/);

  const sameId = structuredClone(template);
  sameId.movements.push({ ...sameId.movements[1] });
  assert.match(parseTemplate(sameId).errors[0], /own id/);

  const noisyRest = structuredClone(template);
  noisyRest.movements[0].output = structuredClone(template.movements[1].output);
  assert.match(parseTemplate(noisyRest).errors[0], /Rest stays silent/);

  const markup = structuredClone(template);
  markup.title = '<script>alert(1)</script>';
  assert.match(parseTemplate(markup).errors[0], /plain words/);

  const linked = structuredClone(template);
  linked.description = 'See https://example.com/pose';
  assert.match(parseTemplate(linked).errors[0], /plain words/);

  const infinite = structuredClone(template);
  infinite.audio.volumeDb = Number.POSITIVE_INFINITY;
  assert.match(parseTemplate(infinite).errors[0], /could not be read/);

  const huge = structuredClone(template);
  huge.instructions = 'a'.repeat(70_000);
  assert.match(parseTemplate(huge).errors[0], /too large/);
});

test('an unfinished activity can be kept privately and cannot be published', () => {
  const { template } = splitLegacyActivity(legacyActivity({
    name: '',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: '', notes: [] },
    ],
  }));
  assert.equal(template.title, 'Untitled activity');
  assert.equal(parseTemplate(template, 'draft').ok, true);
  assert.match(parseTemplate(template, 'publish').errors[0], /needs a name|a sound|one movement/);
});

test('calibration keeps pose numbers and rejects a person, a picture, or a bad mask', () => {
  const { calibration, template } = splitLegacyActivity(legacyActivity());
  assert.equal(parseCalibration({ ...calibration, participant: 'Alex' }).ok, false);
  assert.match(parseCalibration({ ...calibration, participant: 'Alex' }).errors[0], /stays off the activity/);
  assert.equal(parseCalibration({ ...calibration, image: 'pixels' }).ok, false);
  const broken = structuredClone(calibration);
  broken.samples[0].vector[3] = 2;
  assert.match(parseCalibration(broken).errors[0], /could not be read/);
  const crowded = structuredClone(calibration);
  crowded.samples = Array.from({ length: 33 }, () => crowded.samples[0]);
  assert.match(parseCalibration(crowded, template.movements.map((movement) => movement.id)).errors[0], /Too many captures/);
  const foreign = structuredClone(calibration);
  foreign.samples[0] = { ...foreign.samples[0], movementId: 'missing' };
  assert.match(parseCalibration(foreign, ['rest', 'arm']).errors[0], /does not match/);
});
