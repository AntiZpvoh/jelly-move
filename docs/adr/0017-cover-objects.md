# ADR 0017 — A published cover is an object, not part of the list

The picture chosen on the name step still belongs to the activity. On this device, and in the account draft, it stays a JPEG, PNG, or WebP data URL. A picture that is not one of those, or that is larger than the stored cover allows, is still ignored.

Sharing uploads that picture to the `covers` bucket and stores the object path on the published version. Explore, Saved, and the activity detail read that path and load the image on its own. They do not receive the picture bytes inside the activity list or the detail payload. The heart on Explore asks only which activities are saved.

An older published version keeps its data URL until its owner next opens My Library. That visit uploads the picture and records the path. The version row otherwise stays as it was.

The banner, the favicon, and the sign-in picture stay with the app. Those pages have to render when no cloud project is configured.

The published payload is that draft without the cover bytes. The object path is stored beside it. This adds to `docs/adr/0005-activity-cover.md`, `docs/adr/0008-shared-model.md`, and `docs/adr/0016-republish-draft.md`.
