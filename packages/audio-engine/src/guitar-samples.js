const ACOUSTIC = [
  'A2', 'A3', 'A4', 'As2', 'As3', 'As4',
  'B2', 'B3', 'B4',
  'C3', 'C4', 'C5', 'Cs3', 'Cs4', 'Cs5',
  'D2', 'D3', 'D4', 'D5', 'Ds2', 'Ds3', 'Ds4',
  'E2', 'E3', 'E4',
  'F2', 'F3', 'F4', 'Fs2', 'Fs3', 'Fs4',
  'G2', 'G3', 'G4', 'Gs2', 'Gs3', 'Gs4',
];

const NYLON = [
  'A2', 'A3', 'A4', 'A5', 'As5',
  'B1', 'B2', 'B3', 'B4',
  'Cs3', 'Cs4', 'Cs5',
  'D2', 'D3', 'D5', 'Ds4',
  'E2', 'E3', 'E4', 'E5',
  'Fs2', 'Fs3', 'Fs4', 'Fs5',
  'G3', 'G5',
  'Gs2', 'Gs4', 'Gs5',
];

function urls(names) {
  const files = {};
  for (const name of names) {
    const sharp = name.match(/^([A-G])s(\d)$/);
    files[sharp ? `${sharp[1]}#${sharp[2]}` : name] = `${name}.mp3`;
  }
  return files;
}

export const GUITAR_SAMPLES = {
  'guitar-acoustic': { baseUrl: '/samples/guitar-acoustic/', urls: urls(ACOUSTIC) },
  'guitar-nylon': { baseUrl: '/samples/guitar-nylon/', urls: urls(NYLON) },
};

export function sampleInstrument(instrumentId) {
  return GUITAR_SAMPLES[instrumentId] ? instrumentId : null;
}
