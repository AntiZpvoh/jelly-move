# M1 local modules

The app still runs from the repository root. Shareable activity data and on-device movement learning now live in separate packages. There is no cloud client and no upload of captures.

| Package | Role |
|---|---|
| `@jelly-move/activity-core` | Template and calibration schemas, legacy split |
| `@jelly-move/motion-engine` | Pose features, centroid recognizer, smoothing |
| `@jelly-move/trigger-engine` | Discrete trigger |
| `@jelly-move/audio-engine` | Soft-synth adapter |
| `@jelly-move/activity-runtime` | Session lifecycle and played / muted / unready |

Install with pnpm. `package-lock.json` is retired after `pnpm test` and `pnpm build` both succeeded. The React app shell remains a later milestone; `src/` re-exports the packages so the current pages keep working.

## Privacy split

`splitLegacyActivity` copies name, movements, notes, strictness, and volume into a template. Captured poses go only to a calibration, and only when the vector is 52 finite numbers with masks of 0 or 1. A picture, diagnosis, or short/invalid sample is not copied into either object. Changing notes does not change `movementSignature`. Changing a movement instruction does.

A draft may omit a movement name or sound. Publishing requires one silent Rest, uniquely named movements, and one to three notes from C, D, E, G, and A in octaves 3–5.

## Behavior changed from the M0 snapshot

A low-confidence or otherwise rejected frame now clears the trigger’s stability window. The same movement must hold steadily again before it can play. Play counts increase only when a note is actually scheduled. Mute and an unready synth stay silent and are not counted.

## Checks

`pnpm test`: 65 passed. That includes the original activity, trigger, and audio tests, the device-copy tests, schema and privacy tests, a stale camera-start test, and a local activity that still plays after the split. `pnpm build` completed. The activities page still opens an existing activity. Camera hardware was not re-run.
