# M4 Publish and Explore

A person can publish an activity after teaching it on this device. Explore lists that public version, including its cover. Someone else can open it and play the trained poses without teaching them again (`docs/adr/0008-shared-model.md`). That playable copy is not added to My Library (`docs/adr/0010-use-without-draft.md`). The same person can save the published activity into My Library as their own draft, more than once. That draft can be edited and taught further on this device, and it cannot be published (`docs/adr/0018-private-copy.md`).

| Route | Screen |
|---|---|
| `/explore` | Search and filters over published activities, plus Saved for the signed-in person |
| `/explore/:activityId` | Current public version |
| `/explore/:activityId/version/:versionId` | One published version |
| `/publish/:localId` | Review, CC BY 4.0 confirmation, and publish |

`supabase/migrations/20261201020000_publish.sql` adds `publish_activity`, public listing, detail, and bookmarks. `supabase/migrations/20261201040000_shared_model.sql` requires the trained pose model and returns the cover with the public list. `supabase/migrations/20261201050000_unpublish.sql` lets the owner take a shared activity out of Explore. `supabase/migrations/20261204000000_republish_draft.sql` clears that public snapshot on withdraw and publishes the current draft as a new version (`docs/adr/0016-republish-draft.md`). A version cannot be edited. A stale draft revision does not publish. The same publish request returns the first result. Reports and moderation stay closed. Deleting an account removes that person’s drafts and published activities from Explore (`docs/adr/0011-delete-account.md`).

Apply it with the other migrations:

```bash
supabase db push
```

## Checks

`pnpm test` covers two accounts, an incomplete draft, a stale revision, an immutable version, public listing, a private activity staying out of Explore, bookmarks, and a private copy that another account can save more than once and cannot publish. The browser check covers Explore and the publish review when the device activity is ready. A live two-account publish needs a configured project and was not run here.
