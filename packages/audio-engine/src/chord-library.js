export const CHORDS = {
  C: ['C3', 'E3', 'G3', 'C4', 'E4'],
  G: ['G2', 'B2', 'D3', 'G3', 'B3', 'G4'],
  Am: ['A2', 'E3', 'A3', 'C4', 'E4'],
  Em: ['E2', 'B2', 'E3', 'G3', 'B3', 'E4'],
  D: ['D3', 'A3', 'D4', 'F#4'],
  A: ['A2', 'E3', 'A3', 'C#4', 'E4'],
  E: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'],
  A7: ['A2', 'E3', 'G3', 'C#4', 'E4'],
  B7: ['B2', 'D#3', 'A3', 'B3', 'F#4'],
  E7: ['E2', 'B2', 'D3', 'G#3', 'B3', 'E4'],
};

export function chordNotes(name) {
  const notes = CHORDS[name];
  return notes ? notes.slice() : null;
}

export function chordForNotes(notes) {
  const key = (Array.isArray(notes) ? notes : []).join(' ');
  const found = Object.entries(CHORDS).find(([, voicing]) => voicing.join(' ') === key);
  return found ? found[0] : '';
}
