# M0 baseline

Recorded 2026-11-30. This is the platform-migration baseline: the local movement-to-music app, plus a private device copy so later milestones can change storage without losing activities. It does not add accounts, cloud saving, React, pnpm, or a new recognizer.

## Snapshot

| Item | Value |
|---|---|
| Tag | `m0-snapshot` |
| Commit | `0eb9ee2a8389b93670b1cc52b7cb8a330d00a41b` |
| Package | `jelly-move@0.1.0` |
| Spec | `docs/Jelly-Move-Platform-Migration-Design-v1.0-EN.md` |

The tag points at the app before the device-copy changes. Those changes sit on top of the tag and are not themselves the snapshot.

## Dependencies

Recorded with Node `v22.14.0` and `npm ls --depth=0`. `package.json` ranges are unchanged. The npm lockfile stays until a later milestone verifies a pnpm workspace.

| Package | Declared | Installed |
|---|---|---|
| `vite` | `^6.4.1` | `6.4.6` |
| `@mediapipe/tasks-vision` | `0.10.35` | `0.10.35` |
| `tone` | `^15.1.22` | `15.1.22` |

## Tracked assets

SHA-256 of the files git tracks. Runtime paths come from `src/config.js`: the pose task is `/models/pose/pose_landmarker_full.task`, and the WASM directory is `/vendor/mediapipe/wasm`. The browser loads them from this origin. Inference tries GPU, then CPU. `numPoses` is 1, running mode is `VIDEO`, and the camera asks for 1280×720 then falls back to the default camera.

`public/models/mvp1/` is tracked only as `.gitkeep`. No Teachable Machine weights are in this commit. The live app does not load that directory.

| Bytes | SHA-256 | Path |
|---:|---|---|
| 9398198 | `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1` | `public/models/pose/pose_landmarker_full.task` |
| 322044 | `e7fd9858e8e8f221d9b96eddc11f8e077f263e0b7bbd79d3cbe882b134274f8c` | `public/vendor/mediapipe/wasm/vision_wasm_internal.js` |
| 11153617 | `6a5c64584c2ab61c763b6e204afbdbc7ce1caf7f5216187322bca8df94f646bc` | `public/vendor/mediapipe/wasm/vision_wasm_internal.wasm` |
| 322082 | `1f1d6215324a1fe62f6742d49a3db911170987ca18ad8c1b75f1a1c82acf2b44` | `public/vendor/mediapipe/wasm/vision_wasm_module_internal.js` |
| 11153641 | `617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756` | `public/vendor/mediapipe/wasm/vision_wasm_module_internal.wasm` |
| 321847 | `438d1fe8ff7f4d946025bc211c291543c037d8a3785ed4eee60f1f521b236296` | `public/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js` |
| 10481398 | `8a3092d34c79d3f57e6ba8592105e8a90f6b07c27891ffecd14cca428bfd3e31` | `public/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm` |
| 414996 | `05afc127ad2a9d4b88a8a382b01b0b7dfa9d2e7036221cacc1cf840068af3c74` | `statics/banner.png` |
| 393683 | `9eedfa54b94bd0b6d911a4e23dca75ea6faf1504dbf939f33da2de3d410cf605` | `statics/logo.png` |

Not every WASM file is fetched for one session. A later build review should measure the bytes actually downloaded.

## Tests

`npm test` on Node `v22.14.0`: **55 passed, 0 failed**.

The original 46 tests are unchanged and still pass. M0 adds 9 tests in `tests/device-backup.test.js`. The golden device copy is `tests/fixtures/device-backup.golden.json`. It contains one current activity with a 52-number sample and one older activity whose sample is only 3 numbers. Restoring that file writes both storage strings back unchanged.

## Device copy

On the activities page, **Save a copy** downloads `jelly-move-copy-YYYY-MM-DD.json`. **Bring a copy back** reads that file. The format id is `jelly-move.device-backup`, version 1.

- Saving a copy only reads `jelly-move.activities.v2` and `jelly-move.activities.v1`. It does not create or rewrite either key.
- The file keeps the raw stored text, including samples that are not 52 numbers long. It is not a public template.
- Bringing a copy back merges by activity id. Activities that exist only on this device stay. The same id is replaced only when the file’s `updatedAt` is newer. A second restore of the same file makes no further write.
- A file that is not this format, is larger than 8 MiB characters, or contains `__proto__`, `constructor`, or `prototype` keys does not change storage. Names are stored as text.
- If the lists already on this device cannot be parsed, restore stops and leaves them untouched.
- If the browser rejects a write, both keys are put back.

This is the backup required before any later migration. It does not upload the file.

## Camera, sound, and trigger behavior

These are the behaviors later milestones have to keep until a versioned change replaces them. Trigger timings and the switchable latch are covered by `tests/trigger.test.js`. Sound defaults and mute are covered by `tests/audio.test.js`. This M0 session did not open a camera or play audio on hardware.

| Behavior | Where it is defined |
|---|---|
| Five steps: Name, Movements, Camera, Sound, Try. Rest cannot be removed and stays silent. | `PRODUCT.md`, `src/design-ui.js` |
| Camera starts on the camera step and Try, and stops when that step is left. The picture is not stored. | `src/main.js`, `src/pose.js` |
| Pose Landmarker Full, local task and WASM, GPU then CPU, one pose, preview mirrored without swapping left/right ids. | `src/pose.js`, `src/pose-frame.js` |
| Capture needs 8 samples. Alike poses are refused. Short legacy samples are dropped from the v2 list and kept in the v1 string. | `src/body-model.js`, `tests/activity.test.js` |
| Soft synth, triangle wave, −18 dB, 0.35 s, velocity 0.55. One to three notes from C D E G A, octaves 3–5. Mute and an unready synth schedule nothing. | `src/audio.js`, `src/config.js` |
| Rest for 200 ms arms the session. A held movement plays once after 150 ms. A different movement can play after the 300 ms cooldown without returning to rest. The same movement plays again only after rest. A gap over 250 ms returns to waiting for rest. | `src/trigger.js`, `src/config.js` |
| Play can pause, mute, and stop. The session list stays on the page and is not saved. | `src/main.js` |
| Permission denied: “Allow the camera so the movement can be seen.” Model load failure: “Body tracking did not load. Refresh the page.” | `src/pose.js` |

One current trigger detail is recorded here so it is not changed by accident. If the same movement is seen again below the confidence line, M0 left the stability candidate in place. M1 clears that candidate on every rejected frame. See `docs/baseline/M1-modules.md`.

## Browser pass for the device copy

Checked in the browser on the local Vite app. Camera and audio hardware were not part of this pass.

- The activities page shows Save a copy and Bring a copy back, including when the list is empty.
- Save a copy leaves the stored lists untouched and reports that the file was saved.
- A chosen copy opens a confirmation that names the activities and states that activities already on this device stay.
- A file that is not a copy is refused and does not change storage.
- Confirming adds the file’s activity and keeps the newer local activity of the same id.
- Cancel closes the confirmation and does not change storage.
- The same panel remains usable at a 390×844 viewport.
