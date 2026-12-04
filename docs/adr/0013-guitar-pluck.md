# ADR 0013 — One note is a guitar pluck, several notes are an arpeggio

A movement with one note plays a single guitar pluck. A movement with two or three notes plays those notes from low to high, 0.16 seconds apart. Rest stays silent. The notes are still C, D, E, G, and A in octaves 3–5.

The sound is a synthesized plucked string, and each note rings for about a second instead of stopping short. No recorded guitar sample is bundled. Already saved activities keep their notes and use this playback the next time they play. Mute, stop, and leaving the page drop a pluck that has not started. A muted or unready sound is still not counted as played.

This replaces the triangle-wave chord recorded in `docs/baseline/M0-baseline.md`.
