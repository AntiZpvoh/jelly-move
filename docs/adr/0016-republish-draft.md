# ADR 0016 — Publishing again shares the current draft

Withdrawing an activity takes it off Explore and clears its public snapshot. The draft stays. An earlier version row stays as it was and is not edited or deleted (`docs/adr/0009-unpublish.md`).

Publishing again writes that draft into a new version and makes that version the one Explore shows. The published payload is the draft payload, so a retrained pose model, a new cover, and a changed movement mapping are what other people play. Repeating the same publish request returns the first result. A different request publishes the draft again, even when the draft matches an older version.

This replaces the part of `docs/adr/0006-publish-scope.md` that put an unchanged draft back on the earlier public version.
