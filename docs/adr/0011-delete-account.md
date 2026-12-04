# ADR 0011 — Deleting an account removes its published activities

Deleting an account removes that person, their drafts, and the activities they published. Those activities leave Explore, including the published versions. Bookmarks of those activities are removed. Another account cannot delete this one.

A copy another person already kept on their own device stays on that device. On the device where the account is deleted, the drafts stored there are removed. A play copy of someone else’s activity stays.

Deleting one draft still asks the owner to withdraw a shared activity first (`docs/adr/0004-delete-draft.md`). Withdrawing still leaves the version as it was (`docs/adr/0009-unpublish.md`).
