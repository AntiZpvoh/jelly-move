export const DEFAULT_MAPPING = {
  RightArmUp: ['C4'],
  LeftArmUp: ['E4'],
  RightLegLift: ['G4'],
  LeftLegLift: ['A4'],
  BothArmsUp: ['C4', 'E4', 'G4'],
};

const PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_PATTERN = /^([A-G])(#|b)?(-?\d+)$/;

export function noteToMidi(note) {
  const match = NOTE_PATTERN.exec(note);
  if (!match) return null;
  let semitone = PITCH_CLASS[match[1]];
  if (match[2] === '#') semitone += 1;
  if (match[2] === 'b') semitone -= 1;
  return (Number(match[3]) + 1) * 12 + semitone;
}

export function midiToNote(midi) {
  const semitone = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NAMES[semitone]}${octave}`;
}

export function transposeNote(note, semitones) {
  const midi = noteToMidi(note);
  if (midi == null || !Number.isInteger(semitones)) {
    throw new Error(`无效音符 ${note}`);
  }
  return midiToNote(midi + semitones);
}

export function notesFor(className, mapping = DEFAULT_MAPPING, semitones = 0) {
  const notes = mapping?.[className];
  if (!Array.isArray(notes) || notes.length === 0) return null;
  return notes.map((note) => transposeNote(note, semitones));
}
