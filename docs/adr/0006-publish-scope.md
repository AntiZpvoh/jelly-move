# ADR 0006 — Publishing shares the current template once

Publishing requires the activity to be taught on this device and an explicit CC BY 4.0 confirmation. The published snapshot includes the trained pose model and the cover (`docs/adr/0008-shared-model.md`). The server stores the saved draft, not a separately uploaded body. Publishing the same draft again returns the current public version. A changed draft can be published as the next version, and the earlier version stays as it was.

`/` stays My Library. Shared activities are listed at `/explore`. Reports and moderation are later work.
