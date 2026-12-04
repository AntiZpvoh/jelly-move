import { applySound, chordForNotes, performanceFor } from '../../../../src/audio.js';
import { octaveOf, pitchOf, setOctave } from '../../../../src/activity.js';
import { IconButton } from './Icon.jsx';
import { TimeScrubber } from './TimeScrubber.jsx';

const PITCHES = ['C', 'D', 'E', 'G', 'A'];
const OCTAVES = [[3, 'Low'], [4, 'Middle'], [5, 'High']];
const INSTRUMENTS = [
  ['guitar-acoustic', 'Acoustic'],
  ['guitar-nylon', 'Nylon'],
  ['soft-synth', 'Soft synth'],
];
const STYLES = [
  ['single-note', 'Note'],
  ['block-chord', 'Chord'],
  ['strum', 'Strum'],
  ['arpeggio', 'Arpeggio'],
];
const CHORD_NAMES = ['C', 'G', 'Am', 'Em', 'D', 'A', 'E'];

function Choice({ pressed, onClick, children }) {
  return (
    <button type="button" className="chip" aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

function Field({ label, children }) {
  return (
    <div className="sound-field">
      <span className="sound-field-label">{label}</span>
      <div className="sound-field-control">{children}</div>
    </div>
  );
}

function Pitches({ notes, single, onPitch, onOctave }) {
  const octave = octaveOf(notes);
  return (
    <>
      <div className="note-keys">
        {PITCHES.map((pitch) => (
          <button
            key={pitch}
            type="button"
            className="note-key"
            aria-pressed={single
              ? pitchOf(notes[0]) === pitch
              : notes.some((note) => pitchOf(note) === pitch)}
            onClick={() => onPitch(pitch, octave)}
          >
            {pitch}
          </button>
        ))}
      </div>
      <div className="octave-keys">
        {OCTAVES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="secondary"
            aria-pressed={octave === value}
            onClick={() => onOctave(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

export function MovementSound({ name, movement, onChange, onListen }) {
  const performance = performanceFor(movement);
  const sequential = performance.style === 'strum' || performance.style === 'arpeggio';
  const chord = performance.chord || chordForNotes(performance.notes);
  const spacingMin = performance.style === 'strum' ? 10 : 50;
  const spacingMax = performance.style === 'strum' ? 80 : 350;
  const spacing = performance.intervalMs ?? (performance.style === 'strum' ? 30 : 150);

  function change(patch) {
    onChange(applySound(movement, patch));
  }

  return (
    <div className="sound-panel">
      <div className="sound-head">
        <strong>{name}</strong>
        <IconButton icon="play" className="secondary" onClick={onListen}>Listen</IconButton>
      </div>
      <Field label="Instrument">
        <div className="sound-choices" role="group" aria-label="Instrument">
          {INSTRUMENTS.map(([id, label]) => (
            <Choice key={id} pressed={performance.instrumentId === id} onClick={() => change({ instrumentId: id })}>
              {label}
            </Choice>
          ))}
        </div>
      </Field>
      <Field label="Style">
        <div className="sound-choices" role="group" aria-label="Playing style">
          {STYLES.map(([id, label]) => (
            <Choice
              key={id}
              pressed={performance.style === id}
              onClick={() => change(id === 'single-note' || chord ? { style: id } : { style: id, chord: 'C' })}
            >
              {label}
            </Choice>
          ))}
        </div>
      </Field>
      {performance.style === 'single-note' ? (
        <Field label="Note">
          <Pitches
            notes={performance.notes}
            single
            onPitch={(pitch, octave) => change({ notes: [`${pitch}${octave}`], chord: '' })}
            onOctave={(value) => change({ notes: setOctave(performance.notes, value), chord: '' })}
          />
        </Field>
      ) : (
        <Field label="Chord">
          <div className="note-keys" role="group" aria-label="Chord">
            {CHORD_NAMES.map((chordName) => (
              <button
                key={chordName}
                type="button"
                className="note-key"
                aria-pressed={chord === chordName}
                onClick={() => change({ chord: chordName })}
              >
                {chordName}
              </button>
            ))}
          </div>
          {chord ? <p className="hint sound-voicing">{performance.notes.join(' ')}</p> : null}
        </Field>
      )}
      {sequential ? (
        <>
          <Field label="Direction">
            <div className="sound-choices" role="group" aria-label="Direction">
              <Choice pressed={performance.direction !== 'reverse'} onClick={() => change({ direction: 'forward' })}>
                Low to high
              </Choice>
              <Choice pressed={performance.direction === 'reverse'} onClick={() => change({ direction: 'reverse' })}>
                High to low
              </Choice>
            </div>
          </Field>
          <Field label="Spacing">
            <TimeScrubber
              label="Spacing"
              min={spacingMin}
              max={spacingMax}
              step={10}
              value={Math.min(spacingMax, Math.max(spacingMin, spacing))}
              onChange={(intervalMs) => change({ intervalMs })}
            />
          </Field>
        </>
      ) : null}
    </div>
  );
}
