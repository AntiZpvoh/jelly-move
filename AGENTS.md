# Agent notes

Before changing product flows, read:

- `docs/Jelly-Move-Platform-Migration-Design-v1.0-EN.md`
- `PRODUCT.md`
- `DESIGN.md`
- `docs/baseline/M0-baseline.md`
- `docs/baseline/M1-modules.md`

The pre-migration snapshot is git tag `m0-snapshot` (`0eb9ee2`). M1 splits the local runtime into `packages/` and keeps captured poses out of the shareable template. The current pages still run from the repository root.

Do not upload body samples, pose vectors, camera frames, or session counts. Do not put backend secrets in frontend `VITE_*` variables. Record an unknown product choice as an ADR instead of inventing one.

A rejected frame clears the trigger stability window, and a muted or unready note is not counted as played. Other trigger, audio, and storage behavior from the M0 baseline stays in place until a versioned change says otherwise.
