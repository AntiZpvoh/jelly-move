# ADR 0014 — The sound step can play a note, a chord, a strum, or an arpeggio

Each movement except rest chooses an instrument and a playing style. One note plays alone. A chord starts its notes together. A strum spaces them 30 ms apart, and an arpeggio spaces them 150 ms apart, unless the therapist changes that spacing. Low to high is the starting direction. Open chords C, G, Am, Em, D, A, and E keep their real string notes, including repeated pitches.

Guitar uses a plucked-string voice. No guitar recording is bundled, because a sample has to be licensed before it can ship. Soft synth remains available. A movement saved before this choice keeps playing as a guitar pluck: one note alone, or several notes as an arpeggio. Rest stays silent. One movement still counts as one play. Mute, stop, and pressing Listen again cancel notes that have not started.

This replaces the fixed 0.16 s gap in `docs/adr/0013-guitar-pluck.md`.
