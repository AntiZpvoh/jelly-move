import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ADA = '11111111-1111-4111-8111-111111111111';
const BEA = '22222222-2222-4222-8222-222222222222';

const preamble = `
  create schema if not exists auth;
  create table if not exists auth.users (
    id uuid primary key,
    raw_user_meta_data jsonb
  );
  create or replace function auth.uid() returns uuid
  language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
`;

function payload(title, extra = {}) {
  return { schemaVersion: 1, title, ...extra };
}

async function database() {
  const db = new PGlite();
  await db.exec(preamble);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
  for (const name of files) {
    await db.exec(readFileSync(new URL(name, dir), 'utf8'));
  }
  await db.query(
    `insert into auth.users (id, raw_user_meta_data) values ($1, '{"display_name":"Ada"}'::jsonb), ($2, '{"display_name":"Bea"}'::jsonb)`,
    [ADA, BEA],
  );
  return db;
}

async function asUser(db, userId, sql, params = []) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await db.query('set role authenticated');
  try {
    return await db.query(sql, params);
  } finally {
    await db.query('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}

async function fails(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  assert.fail('expected the command to be refused');
  return null;
}

test('two accounts cannot read or change each other’s drafts', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-1') as result`,
    [JSON.stringify(payload('Ada reach'))],
  );
  const adaDraft = created.rows[0].result;
  assert.equal(adaDraft.draftRevision, 1);

  const beaReads = await asUser(db, BEA, 'select activity_id from public.activity_drafts');
  assert.equal(beaReads.rows.length, 0);

  const beaList = await asUser(db, BEA, 'select * from public.list_my_drafts()');
  assert.equal(beaList.rows.length, 0);

  const beaActivities = await asUser(db, BEA, 'select id from public.activities');
  assert.equal(beaActivities.rows.length, 0);

  const refused = await fails(() => asUser(
    db,
    BEA,
    `select public.save_draft($1::uuid, 1, $2::jsonb)`,
    [adaDraft.activityId, JSON.stringify(payload('Taken'))],
  ));
  assert.match(refused.message, /could not be found/);

  const direct = await fails(() => asUser(
    db,
    BEA,
    `insert into public.activity_drafts (activity_id, payload, draft_revision) values ($1::uuid, '{"schemaVersion":1}'::jsonb, 1)`,
    [adaDraft.activityId],
  ));
  assert.match(direct.message, /permission denied|row-level security/i);

  const still = await asUser(db, ADA, 'select payload->>\'title\' as title, draft_revision from public.activity_drafts');
  assert.equal(still.rows.length, 1);
  assert.equal(still.rows[0].title, 'Ada reach');
  assert.equal(still.rows[0].draft_revision, 1);
});

test('importing the same device activity twice returns the same draft and does not replace it', async () => {
  const db = await database();
  const first = await asUser(
    db,
    ADA,
    `select public.import_legacy('local-1', $1::jsonb, 'import-ada-1') as result`,
    [JSON.stringify(payload('Seated reach'))],
  );
  const second = await asUser(
    db,
    ADA,
    `select public.import_legacy('local-1', $1::jsonb, 'import-ada-2') as result`,
    [JSON.stringify(payload('Seated reach'))],
  );
  assert.equal(second.rows[0].result.activityId, first.rows[0].result.activityId);
  assert.equal(second.rows[0].result.draftRevision, 1);

  const changed = await fails(() => asUser(
    db,
    ADA,
    `select public.import_legacy('local-1', $1::jsonb, 'import-ada-3') as result`,
    [JSON.stringify(payload('Different reach'))],
  ));
  assert.match(changed.message, /different content/);

  const bea = await asUser(
    db,
    BEA,
    `select public.import_legacy('local-1', $1::jsonb, 'import-bea-1') as result`,
    [JSON.stringify(payload('Seated reach'))],
  );
  assert.notEqual(bea.rows[0].result.activityId, first.rows[0].result.activityId);

  const samples = await fails(() => asUser(
    db,
    ADA,
    `select public.import_legacy('local-2', $1::jsonb, 'import-ada-4') as result`,
    [JSON.stringify(payload('With poses', { samples: [{ movementId: 'arm', vector: [1] }] }))],
  ));
  assert.match(samples.message, /cannot be shared/);
  const count = await db.query('select count(*)::int as count from public.activity_drafts');
  assert.equal(count.rows[0].count, 2);
});

test('a stale draft revision is refused and the stored draft stays as it was', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-2') as result`,
    [JSON.stringify(payload('First'))],
  );
  const id = created.rows[0].result.activityId;
  const saved = await asUser(
    db,
    ADA,
    `select public.save_draft($1::uuid, 1, $2::jsonb) as result`,
    [id, JSON.stringify(payload('Second'))],
  );
  assert.equal(saved.rows[0].result.draftRevision, 2);

  const stale = await fails(() => asUser(
    db,
    ADA,
    `select public.save_draft($1::uuid, 1, $2::jsonb) as result`,
    [id, JSON.stringify(payload('Third'))],
  ));
  assert.match(stale.message, /saved somewhere else/);

  const row = await db.query(
    `select draft_revision, payload->>'title' as title from public.activity_drafts where activity_id = $1`,
    [id],
  );
  assert.equal(row.rows[0].draft_revision, 2);
  assert.equal(row.rows[0].title, 'Second');
});

test('deleting a draft removes that account copy and lets the same device activity be saved again', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.import_legacy('local-9', $1::jsonb, 'import-ada-9') as result`,
    [JSON.stringify(payload('Ada reach'))],
  );
  const id = created.rows[0].result.activityId;
  await asUser(
    db,
    BEA,
    `select public.create_draft($1::jsonb, 'create-bea-9')`,
    [JSON.stringify(payload('Bea reach'))],
  );

  const refused = await fails(() => asUser(db, BEA, 'select public.delete_draft($1::uuid)', [id]));
  assert.match(refused.message, /could not be found/);
  const still = await asUser(db, ADA, 'select activity_id from public.list_my_drafts()');
  assert.equal(still.rows.length, 1);

  await asUser(db, ADA, 'select public.delete_draft($1::uuid)', [id]);
  const gone = await asUser(db, ADA, 'select activity_id from public.list_my_drafts()');
  assert.equal(gone.rows.length, 0);
  const stored = await db.query('select count(*)::int as count from public.activities where owner_id = $1', [ADA]);
  assert.equal(stored.rows[0].count, 0);
  const imports = await db.query('select count(*)::int as count from public.legacy_imports where owner_id = $1', [ADA]);
  assert.equal(imports.rows[0].count, 0);
  const bea = await asUser(db, BEA, 'select activity_id from public.list_my_drafts()');
  assert.equal(bea.rows.length, 1);

  const again = await asUser(
    db,
    ADA,
    `select public.import_legacy('local-9', $1::jsonb, 'import-ada-10') as result`,
    [JSON.stringify(payload('Ada reach again'))],
  );
  assert.notEqual(again.rows[0].result.activityId, id);
});

function shareable(title, note = 'C4') {
  const rest = Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : 0));
  const raised = rest.map((value, index) => (index % 4 === 1 ? 1 : value));
  return {
    schemaVersion: 1,
    title,
    description: 'Comfortable reaching.',
    cover: 'data:image/jpeg;base64,aaaa',
    movements: [
      { id: 'rest', name: 'Rest', output: null },
      { id: 'arm', name: 'Raise right hand', output: { notes: [note] } },
    ],
    recognition: {
      model: {
        maxDistance: 1,
        centroids: [
          { id: 'rest', mean: rest },
          { id: 'arm', mean: raised },
        ],
      },
    },
    tags: ['upper-limb', 'seated'],
  };
}

test('publishing creates one immutable public version and a second person can find it', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-pub') as result`,
    [JSON.stringify(shareable('Gentle reaching'))],
  );
  const id = created.rows[0].result.activityId;

  const incomplete = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-empty') as result`,
    [JSON.stringify({ schemaVersion: 1, title: 'Empty' })],
  );
  const emptyId = incomplete.rows[0].result.activityId;
  const refusedEmpty = await fails(() => asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-empty') as result`,
    [emptyId],
  ));
  assert.match(refusedEmpty.message, /resting pose|could not be read|movement/);

  const wrongLicense = await fails(() => asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC0', 'publish-license') as result`,
    [id],
  ));
  assert.match(wrongLicense.message, /CC BY 4.0/);

  const stale = await fails(() => asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 2, 'CC-BY-4.0', 'publish-stale') as result`,
    [id],
  ));
  assert.match(stale.message, /saved somewhere else/);

  const coverPath = `${id}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`;
  const published = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-ada-1', $2) as result`,
    [id, coverPath],
  );
  const again = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-ada-1', $2) as result`,
    [id, coverPath],
  );
  assert.equal(again.rows[0].result.versionId, published.rows[0].result.versionId);
  assert.equal(published.rows[0].result.versionNumber, 1);

  await asUser(
    db,
    ADA,
    `select public.save_draft($1::uuid, $2::int, $3::jsonb)`,
    [id, again.rows[0].result.draftRevision, JSON.stringify(shareable('Gentle reaching', 'D4'))],
  );
  const conflict = await fails(() => asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-ada-1') as result`,
    [id],
  ));
  assert.match(conflict.message, /does not match the earlier one/);

  const versions = await db.query(
    'select count(*)::int as count from public.activity_versions where activity_id = $1',
    [id],
  );
  assert.equal(versions.rows[0].count, 1);
  const stored = await db.query(
    `select payload::text as payload from public.activity_versions where activity_id = $1`,
    [id],
  );
  assert.equal(stored.rows[0].payload.includes('samples'), false);
  assert.equal(stored.rows[0].payload.includes('data:image'), false);
  assert.equal(stored.rows[0].payload.includes('vector'), false);
  assert.match(stored.rows[0].payload, /maxDistance/);
  assert.equal(stored.rows[0].payload.includes('"samples"'), false);

  const changed = await fails(() => db.query(
    `update public.activity_versions set license = 'CC0' where activity_id = $1`,
    [id],
  ));
  assert.match(changed.message, /cannot change/);

  const other = await fails(() => asUser(
    db,
    BEA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-bea-1') as result`,
    [id],
  ));
  assert.match(other.message, /could not be found/);

  const listed = await asUser(db, BEA, `select title, cover from public.list_public_activities('reaching', 'upper-limb')`);
  assert.equal(listed.rows[0].title, 'Gentle reaching');
  assert.equal(listed.rows[0].cover, coverPath);
  await db.query('set role anon');
  let publicRows;
  try {
    publicRows = await db.query(`select title from public.list_public_activities('', 'all')`);
  } finally {
    await db.query('reset role');
  }
  assert.equal(publicRows.rows.some((row) => row.title === 'Gentle reaching'), true);
  const hidden = await db.query(`select public.get_activity_detail($1::uuid) as detail`, [emptyId]);
  assert.equal(hidden.rows[0].detail, null);

  const detail = await asUser(
    db,
    BEA,
    `select public.get_activity_detail($1::uuid) as detail`,
    [id],
  );
  assert.equal(detail.rows[0].detail.authorDisplay, 'Ada');
  assert.equal(detail.rows[0].detail.versionNumber, 1);
  assert.equal(detail.rows[0].detail.coverPath, coverPath);
  assert.equal(JSON.stringify(detail.rows[0].detail.payload).includes('data:image'), false);

  await asUser(db, BEA, 'select public.set_bookmark($1::uuid, true)', [id]);
  const privateMark = await fails(() => asUser(db, BEA, 'select public.set_bookmark($1::uuid, true)', [emptyId]));
  assert.match(privateMark.message, /could not be found/);
  const adaMarks = await asUser(db, ADA, 'select activity_id from public.list_my_bookmarks()');
  assert.equal(adaMarks.rows.length, 0);
  const beaMarks = await asUser(db, BEA, 'select title, cover from public.list_my_bookmarks()');
  assert.equal(beaMarks.rows[0].title, 'Gentle reaching');
  assert.equal(beaMarks.rows[0].cover, coverPath);
  const beaIds = await asUser(db, BEA, 'select activity_id from public.list_my_bookmark_ids()');
  assert.deepEqual(beaIds.rows.map((row) => row.activity_id), [id]);
  const adaIds = await asUser(db, ADA, 'select activity_id from public.list_my_bookmark_ids()');
  assert.equal(adaIds.rows.length, 0);

  const second = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, $2::int, 'CC-BY-4.0', 'publish-ada-2') as result`,
    [id, again.rows[0].result.draftRevision + 1],
  );
  assert.equal(second.rows[0].result.versionNumber, 2);
  const firstPayload = await db.query(
    `select payload->>'title' as title, payload->'movements'->1->'output'->'notes'->>0 as note
     from public.activity_versions where activity_id = $1 and version_number = 1`,
    [id],
  );
  assert.equal(firstPayload.rows[0].note, 'C4');
  const direct = await fails(() => asUser(
    db,
    ADA,
    `insert into public.activity_versions (activity_id, version_number, payload, license, visibility, content_hash)
     values ($1::uuid, 9, '{"schemaVersion":1}'::jsonb, 'CC-BY-4.0', 'public', 'x')`,
    [id],
  ));
  assert.match(direct.message, /permission denied|row-level security/i);
});

test('a draft without a trained model is not published', async () => {
  const db = await database();
  const bare = shareable('No model');
  delete bare.recognition;
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-norule') as result`,
    [JSON.stringify(bare)],
  );
  const id = created.rows[0].result.activityId;
  const refused = await fails(() => asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-norule') as result`,
    [id],
  ));
  assert.match(refused.message, /Teach the movements/);
  const versions = await db.query(
    'select count(*)::int as count from public.activity_versions where activity_id = $1',
    [id],
  );
  assert.equal(versions.rows[0].count, 0);
});

test('the owner can unpublish a shared activity and publish that draft again', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-down') as result`,
    [JSON.stringify(shareable('Take down'))],
  );
  const id = created.rows[0].result.activityId;
  const published = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-down-1') as result`,
    [id],
  );
  const revision = published.rows[0].result.draftRevision;

  const refused = await fails(() => asUser(db, BEA, 'select public.unpublish_activity($1::uuid)', [id]));
  assert.match(refused.message, /could not be found/);
  const blocked = await fails(() => asUser(db, ADA, 'select public.delete_draft($1::uuid)', [id]));
  assert.match(blocked.message, /Withdraw/);

  await asUser(db, ADA, 'select public.unpublish_activity($1::uuid)', [id]);
  const hidden = await asUser(db, BEA, `select title from public.list_public_activities('take down', 'all')`);
  assert.equal(hidden.rows.length, 0);
  const cleared = await db.query('select current_version_id from public.activities where id = $1', [id]);
  assert.equal(cleared.rows[0].current_version_id, null);
  const detail = await db.query(`select public.get_activity_detail($1::uuid) as detail`, [id]);
  assert.equal(detail.rows[0].detail, null);
  const still = await asUser(db, ADA, 'select distribution_state from public.list_my_drafts()');
  assert.equal(still.rows[0].distribution_state, 'private');

  await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, $2::int, 'CC-BY-4.0', 'publish-down-2') as result`,
    [id, revision],
  );
  const back = await asUser(db, BEA, `select title from public.list_public_activities('', 'all')`);
  assert.equal(back.rows.some((row) => row.title === 'Take down'), true);

  await asUser(db, ADA, 'select public.unpublish_activity($1::uuid)', [id]);
  await asUser(db, ADA, 'select public.delete_draft($1::uuid)', [id]);
  const gone = await asUser(db, ADA, 'select activity_id from public.list_my_drafts()');
  assert.equal(gone.rows.length, 0);
  const versions = await db.query(
    'select count(*)::int as count from public.activity_versions where activity_id = $1',
    [id],
  );
  assert.equal(versions.rows[0].count, 2);
});

test('publishing again shares the edited draft, including a retrained model', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-again') as result`,
    [JSON.stringify(shareable('First pose', 'C4'))],
  );
  const id = created.rows[0].result.activityId;
  const published = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-again-1') as result`,
    [id],
  );
  await asUser(db, ADA, 'select public.unpublish_activity($1::uuid)', [id]);
  const edited = shareable('Retrained pose', 'E4');
  edited.recognition.model.maxDistance = 0.4;
  edited.recognition.model.centroids[1].mean[1] = 0.2;
  const saved = await asUser(
    db,
    ADA,
    `select public.save_draft($1::uuid, $2::int, $3::jsonb) as result`,
    [id, published.rows[0].result.draftRevision, JSON.stringify(edited)],
  );
  const again = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, $2::int, 'CC-BY-4.0', 'publish-again-2') as result`,
    [id, saved.rows[0].result.draftRevision],
  );
  assert.equal(again.rows[0].result.versionNumber, 2);
  const listed = await asUser(db, BEA, `select title from public.list_public_activities('retrained', 'all')`);
  assert.equal(listed.rows[0].title, 'Retrained pose');
  const match = await db.query(
    `select (v.payload = d.payload - 'cover') as same,
            v.payload->'movements'->1->'output'->'notes'->>0 as note,
            (v.payload->'recognition'->'model'->>'maxDistance')::float as distance
     from public.activity_versions v
     join public.activity_drafts d on d.activity_id = v.activity_id
     join public.activities a on a.current_version_id = v.id
     where v.activity_id = $1`,
    [id],
  );
  assert.equal(match.rows[0].same, true);
  assert.equal(match.rows[0].note, 'E4');
  assert.equal(match.rows[0].distance, 0.4);
  const first = await db.query(
    `select payload->>'title' as title from public.activity_versions
     where activity_id = $1 and version_number = 1`,
    [id],
  );
  assert.equal(first.rows[0].title, 'First pose');
});

test('deleting an account removes that person’s drafts and published activities', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-del') as result`,
    [JSON.stringify(shareable('Ada shared'))],
  );
  const id = created.rows[0].result.activityId;
  await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-ada-del')`,
    [id],
  );
  await asUser(db, BEA, 'select public.set_bookmark($1::uuid, true)', [id]);

  const anonymous = await fails(() => db.query('select public.delete_account()'));
  assert.match(anonymous.message, /Sign in/);

  await asUser(db, ADA, 'select public.delete_account()');

  const ada = await db.query('select id from auth.users where id = $1', [ADA]);
  assert.equal(ada.rows.length, 0);
  const profile = await db.query('select id from public.profiles where id = $1', [ADA]);
  assert.equal(profile.rows.length, 0);
  const activities = await db.query('select id from public.activities where owner_id = $1', [ADA]);
  assert.equal(activities.rows.length, 0);
  const versions = await db.query('select id from public.activity_versions where activity_id = $1', [id]);
  assert.equal(versions.rows.length, 0);
  const listed = await asUser(db, BEA, `select title from public.list_public_activities('', 'all')`);
  assert.equal(listed.rows.some((row) => row.title === 'Ada shared'), false);
  const marks = await db.query('select activity_id from public.bookmarks where activity_id = $1', [id]);
  assert.equal(marks.rows.length, 0);
  const bea = await db.query('select id from auth.users where id = $1', [BEA]);
  assert.equal(bea.rows.length, 1);
});

test('an older published cover can be stored once, and the list never returns the picture bytes', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-cover') as result`,
    [JSON.stringify(shareable('Cover later'))],
  );
  const id = created.rows[0].result.activityId;
  const published = await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-cover-1') as result`,
    [id],
  );
  const versionId = published.rows[0].result.versionId;
  await db.exec('alter table public.activity_versions disable trigger activity_versions_immutable');
  await db.query(
    `update public.activity_versions set payload = payload || $2::jsonb, cover_path = null where id = $1`,
    [versionId, JSON.stringify({ cover: 'data:image/jpeg;base64,aaaa' })],
  );
  await db.exec('alter table public.activity_versions enable trigger activity_versions_immutable');
  const bare = await asUser(db, BEA, `select cover from public.list_public_activities('cover later', 'all')`);
  assert.equal(bare.rows[0].cover, '');
  const pending = await asUser(db, ADA, 'select activity_id, cover from public.list_covers_pending()');
  assert.equal(pending.rows[0].activity_id, id);
  assert.equal(pending.rows[0].cover, 'data:image/jpeg;base64,aaaa');
  const hidden = await asUser(db, BEA, 'select activity_id from public.list_covers_pending()');
  assert.equal(hidden.rows.length, 0);

  const path = `${id}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp`;
  const stranger = await fails(() => asUser(
    db,
    BEA,
    'select public.attach_activity_cover($1::uuid, $2)',
    [versionId, path],
  ));
  assert.match(stranger.message, /could not be found/);
  await asUser(db, ADA, 'select public.attach_activity_cover($1::uuid, $2)', [versionId, path]);
  const listed = await asUser(db, BEA, `select cover from public.list_public_activities('cover later', 'all')`);
  assert.equal(listed.rows[0].cover, path);
  const stored = await db.query(
    `select payload::text as payload from public.activity_versions where id = $1`,
    [versionId],
  );
  assert.equal(stored.rows[0].payload.includes('data:image'), false);
  const done = await asUser(db, ADA, 'select activity_id from public.list_covers_pending()');
  assert.equal(done.rows.length, 0);
  const replaced = await fails(() => asUser(
    db,
    ADA,
    'select public.attach_activity_cover($1::uuid, $2)',
    [versionId, `${id}/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp`],
  ));
  assert.match(replaced.message, /cannot change/);
  const edited = await fails(() => db.query(
    `update public.activity_versions set cover_path = $2 where id = $1`,
    [versionId, `${id}/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webp`],
  ));
  assert.match(edited.message, /cannot change/);
});

test('a Google account name is stored on the profile', async () => {
  const db = await database();
  const google = '33333333-3333-4333-8333-333333333333';
  await db.query(
    `insert into auth.users (id, raw_user_meta_data) values ($1, '{"full_name":"Ada Google"}'::jsonb)`,
    [google],
  );
  const named = await db.query('select display_name from public.profiles where id = $1', [google]);
  assert.equal(named.rows[0].display_name, 'Ada Google');

  const link = '44444444-4444-4444-8444-444444444444';
  await db.query(
    `insert into auth.users (id, raw_user_meta_data) values ($1, '{"full_name":"https://example.test"}'::jsonb)`,
    [link],
  );
  const refused = await db.query('select display_name from public.profiles where id = $1', [link]);
  assert.equal(refused.rows[0].display_name, 'Member');
});

test('another account can save more than one private copy and cannot publish it', async () => {
  const db = await database();
  const created = await asUser(
    db,
    ADA,
    `select public.create_draft($1::jsonb, 'create-ada-copy') as result`,
    [JSON.stringify(shareable('Gentle reaching'))],
  );
  const id = created.rows[0].result.activityId;
  const coverPath = `${id}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`;
  await asUser(
    db,
    ADA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-ada-copy', $2)`,
    [id, coverPath],
  );

  const adaDetail = await asUser(db, ADA, `select public.get_activity_detail($1::uuid) as detail`, [id]);
  assert.equal(adaDetail.rows[0].detail.owned, true);
  const beaDetail = await asUser(db, BEA, `select public.get_activity_detail($1::uuid) as detail`, [id]);
  assert.equal(beaDetail.rows[0].detail.owned, false);

  const ownerCopy = await fails(() => asUser(
    db,
    ADA,
    `select public.copy_public_activity($1::uuid, 'ada-copy-1', 'copy-ada-1')`,
    [id],
  ));
  assert.match(ownerCopy.message, /already in your library/);

  const first = await asUser(
    db,
    BEA,
    `select public.copy_public_activity($1::uuid, 'bea-copy-1', 'copy-bea-1') as result`,
    [id],
  );
  const again = await asUser(
    db,
    BEA,
    `select public.copy_public_activity($1::uuid, 'bea-copy-1', 'copy-bea-1') as result`,
    [id],
  );
  assert.equal(again.rows[0].result.activityId, first.rows[0].result.activityId);
  const second = await asUser(
    db,
    BEA,
    `select public.copy_public_activity($1::uuid, 'bea-copy-2', 'copy-bea-2') as result`,
    [id],
  );
  assert.notEqual(second.rows[0].result.activityId, first.rows[0].result.activityId);

  const listed = await asUser(db, BEA, 'select activity_id, copied, legacy_id, payload::text as payload from public.list_my_drafts()');
  assert.equal(listed.rows.length, 2);
  assert.equal(listed.rows.every((row) => row.copied === true), true);
  assert.equal(listed.rows.some((row) => row.legacy_id === 'bea-copy-1'), true);
  assert.equal(listed.rows.every((row) => row.payload.includes('"samples"') === false), true);
  assert.equal(listed.rows.every((row) => row.payload.includes('maxDistance')), true);
  assert.equal(listed.rows.every((row) => row.payload.includes('data:image') === false), true);

  const hidden = await fails(() => asUser(
    db,
    BEA,
    `select public.copy_public_activity('99999999-9999-4999-8999-999999999999'::uuid, 'bea-copy-3', 'copy-bea-3')`,
  ));
  assert.match(hidden.message, /could not be found/);

  const published = await fails(() => asUser(
    db,
    BEA,
    `select public.publish_activity($1::uuid, 1, 'CC-BY-4.0', 'publish-bea-copy')`,
    [first.rows[0].result.activityId],
  ));
  assert.match(published.message, /stays in your library/);

  await asUser(db, BEA, 'select public.delete_draft($1::uuid)', [first.rows[0].result.activityId]);
  const remaining = await asUser(db, BEA, 'select activity_id from public.list_my_drafts()');
  assert.deepEqual(remaining.rows.map((row) => row.activity_id), [second.rows[0].result.activityId]);
  const stillPublic = await asUser(db, BEA, `select public.get_activity_detail($1::uuid) as detail`, [id]);
  assert.equal(stillPublic.rows[0].detail.activityId, id);
});
