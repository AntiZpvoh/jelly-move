# ADR 0015 — Acoustic and nylon guitars use hosted recordings

The guitar choices are now recordings, not the plucked-string synthesizer. Acoustic is the steel-string set from the University of Iowa Musical Instrument Samples. Nylon is quartertone’s classical guitar from Freesound. Both were edited by Nicholaus P. Brosowsky and are used under CC BY 3.0. The mp3 files live with the app, and the credit notice is `public/samples/CREDITS.txt`. The app does not request GitHub while someone is playing.

A movement that was saved as the plucked guitar, or that has no instrument yet, plays the acoustic guitar. Soft synth stays a separate choice. Nylon is used only when the therapist selects it. If a recording has not loaded, Listen waits. If it cannot load, nothing is reported as played. Mute, stop, and pressing Listen again still cancel notes that have not started.

This replaces the plucked-string guitar in `docs/adr/0014-virtual-guitar.md` as the sound of the guitar choices. The four playing styles and the open chords stay as they are.
