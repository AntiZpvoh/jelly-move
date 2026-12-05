# Agent notes

Before changing product flows, read:

- `docs/Jelly-Move-Platform-Migration-Design-v1.0-EN.md`
- `PRODUCT.md`
- `DESIGN.md`
- `docs/baseline/M0-baseline.md`
- `docs/baseline/M1-modules.md`
- `docs/baseline/M2-react.md`
- `docs/baseline/M3-cloud.md`
- `docs/baseline/M4-publish.md`

The pre-migration snapshot is git tag `m0-snapshot` (`0eb9ee2`). M1 splits the local runtime into `packages/` and keeps captured poses out of the shareable template. M2 serves the React app from `apps/web`; `pnpm dev` and `pnpm build` build that app into `dist/`. The previous pages stay at `/legacy.html` and use the same device storage. Until community activities exist, `/` opens My Library (`docs/adr/0001-library-home.md`). Explore lists published activities (`docs/adr/0003-explore-samples.md`). M3 adds a signed-in private draft library. M4 publishes an immutable public version. Another person plays its trained pose model without teaching it again (`docs/adr/0008-shared-model.md`). Reports and moderation are not in M4 (`docs/baseline/M4-publish.md`). A person who did not create a published activity can save more than one private copy in My Library. Those copies can be edited and taught further on this device, and they cannot be published (`docs/adr/0018-private-copy.md`). My Library lists one card per draft. Using a published activity does not add a draft (`docs/adr/0010-use-without-draft.md`). Deleting a draft removes that card and its device copy. The owner can withdraw a shared activity, which removes it from Explore and leaves the draft (`docs/adr/0004-delete-draft.md`, `docs/adr/0009-unpublish.md`). A cover picture is shared with the activity (`docs/adr/0005-activity-cover.md`). Cloud saving stays off until a public Supabase URL and anon key are set (`docs/adr/0002-cloud-config.md`). Signing out clears that account’s cloud links, leaves device activities in place, and does not list that account’s drafts. A different signed-in account does not list them either.

Do not upload camera frames or session counts. A shared activity includes its trained pose model and cover. The capture list stays on the device. Do not put backend secrets in frontend `VITE_*` variables. Record an unknown product choice as an ADR instead of inventing one.

A rejected frame clears the trigger stability window, and a muted or unready note is not counted as played. Other trigger, audio, and storage behavior from the M0 baseline stays in place until a versioned change says otherwise.
