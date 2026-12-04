# M3 Cloud private library

Signed-in drafts live in Supabase. Captured poses stay in this browser. Publishing, Explore listings, and bookmarks are not in this milestone; their tables exist and stay closed.

| Route | Screen |
|---|---|
| `/auth` | My Library, with sign-in opened over it |
| `/library` | One draft card per activity |

`supabase/migrations/20261201000000_private_library.sql` creates the private library. A person can read and change only their own drafts. `import_legacy` returns the same draft for the same account, device id, and template, and refuses a different template. `save_draft` refuses a stale revision and leaves the stored draft unchanged. `delete_draft` removes that account draft and its import link. A later change removes the matching device copy and asks the owner to withdraw before deleting a shared draft (`docs/adr/0004-delete-draft.md`). Signing out clears `jelly-move.account.v1.<user>` and leaves `jelly-move.activities.v2` in place.

Without the public project URL and a publishable or anon key, sign-in explains that cloud saving is not set up (`docs/adr/0002-cloud-config.md`). Put those in `apps/web/.env.local`. Do not put a secret or service-role key in any `VITE_*` name.

Apply the migration with the Supabase CLI against the project you intend to use:

```bash
supabase db push
```

## Checks

`pnpm test` includes the device-library split, two-account draft access, repeated import, a stale save, and logout isolation. The browser check covers the signed-out library and the sign-in page when no project is configured. A live two-account sign-in needs a configured project and was not run here.
