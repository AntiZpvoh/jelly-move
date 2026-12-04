-- A published cover is an object path. List and detail responses do not carry the picture bytes.

alter table public.activity_versions
  add column cover_path text;

alter table public.activity_versions
  add constraint activity_versions_cover_path_shape
  check (
    cover_path is null
    or cover_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|png|jpe?g)$'
  );

create or replace function public.reject_immutable_change()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and current_setting('jellymove.deleting_account', true) = 'on' then
    return old;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('jellymove.attaching_cover', true) = 'on'
     and old.cover_path is null
     and new.cover_path is not null
     and new.id = old.id
     and new.activity_id = old.activity_id
     and new.version_number = old.version_number
     and new.license is not distinct from old.license
     and new.visibility is not distinct from old.visibility
     and new.published_at is not distinct from old.published_at
     and new.attribution is not distinct from old.attribution
     and new.content_hash is not distinct from old.content_hash
     and new.payload = old.payload - 'cover'
  then
    return new;
  end if;
  raise exception 'A published record cannot change.';
end;
$$;

drop function if exists public.publish_activity(uuid, integer, text, text);

create function public.publish_activity(
  activity_id uuid,
  expected_draft_revision integer,
  license text,
  idempotency_key text,
  cover_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  draft_payload jsonb;
  current_revision integer;
  problem text;
  digest text;
  content_digest text;
  existing_command public.command_requests%rowtype;
  next_number integer;
  new_version uuid;
  next_revision integer;
  author text;
  result jsonb;
  published_payload jsonb;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if license is distinct from 'CC-BY-4.0' then
    raise exception 'Choose CC BY 4.0 before sharing.' using errcode = '22023';
  end if;
  if idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'This activity could not be shared.' using errcode = '22023';
  end if;
  if cover_path is not null and cover_path !~ (
    '^' || publish_activity.activity_id::text || '/[0-9a-f-]{36}\.(webp|png|jpe?g)$'
  ) then
    raise exception 'The cover picture could not be stored.' using errcode = '22023';
  end if;
  select a.owner_id, d.payload, d.draft_revision
    into owner, draft_payload, current_revision
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  where d.activity_id = publish_activity.activity_id
  for update of d, a;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  digest := md5(
    license || '|' || expected_draft_revision::text || '|'
    || coalesce(cover_path, '') || '|' || draft_payload::text
  );
  select * into existing_command
  from public.command_requests
  where caller_id = uid
    and command = 'publishActivity'
    and command_requests.idempotency_key = publish_activity.idempotency_key;
  if found then
    if existing_command.request_hash is distinct from digest then
      raise exception 'This request does not match the earlier one.' using errcode = '40001';
    end if;
    return existing_command.result;
  end if;
  if current_revision is distinct from expected_draft_revision then
    raise exception 'This draft was saved somewhere else. Reload it before saving again.' using errcode = '40001';
  end if;
  problem := public.publish_problem(draft_payload);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  published_payload := draft_payload - 'cover';
  content_digest := md5(draft_payload::text);
  select coalesce(max(version_number), 0) + 1 into next_number
  from public.activity_versions
  where activity_versions.activity_id = publish_activity.activity_id;
  select display_name into author from public.profiles where id = uid;
  insert into public.activity_versions (
    activity_id, version_number, payload, license, visibility, attribution, content_hash, cover_path
  ) values (
    publish_activity.activity_id,
    next_number,
    published_payload,
    publish_activity.license,
    'public',
    jsonb_build_object('authorDisplay', coalesce(author, 'Member')),
    content_digest,
    cover_path
  ) returning id into new_version;
  update public.activity_drafts
  set base_version_id = new_version,
      draft_revision = draft_revision + 1,
      updated_at = now()
  where activity_drafts.activity_id = publish_activity.activity_id
  returning draft_revision into next_revision;
  update public.activities
  set current_version_id = new_version,
      distribution_state = 'public',
      updated_at = now()
  where id = publish_activity.activity_id;
  result := jsonb_build_object(
    'activityId', publish_activity.activity_id,
    'versionId', new_version,
    'versionNumber', next_number,
    'draftRevision', next_revision
  );
  insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
  values (uid, 'publishActivity', idempotency_key, digest, result);
  return result;
end;
$$;

create or replace function public.list_public_activities(
  query text default '',
  filter text default 'all',
  cursor_published_at timestamptz default null,
  cursor_id uuid default null
)
returns table (
  activity_id uuid,
  version_id uuid,
  version_number integer,
  title text,
  description text,
  author_display text,
  tags jsonb,
  cover text,
  published_at timestamptz,
  license text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  needle text := replace(replace(replace(coalesce(query, ''), '\', '\\'), '%', '\%'), '_', '\_');
  allowed boolean := coalesce(filter, 'all') in (
    'all', '', 'upper-limb', 'lower-limb', 'seated', 'standing', 'soft-synth'
  );
begin
  if not allowed then
    return;
  end if;
  return query
  select
    a.id,
    v.id,
    v.version_number,
    coalesce(nullif(trim(v.payload->>'title'), ''), 'Untitled activity'),
    coalesce(v.payload->>'description', ''),
    coalesce(p.display_name, 'Member'),
    coalesce(v.payload->'tags', '[]'::jsonb),
    coalesce(v.cover_path, ''),
    v.published_at,
    v.license
  from public.activities a
  join public.activity_versions v on v.id = a.current_version_id
  left join public.profiles p on p.id = a.owner_id
  where a.distribution_state = 'public'
    and a.archived_at is null
    and v.visibility = 'public'
    and (
      needle = ''
      or v.payload->>'title' ilike '%' || needle || '%' escape '\'
      or v.payload->>'description' ilike '%' || needle || '%' escape '\'
      or v.payload->>'instructions' ilike '%' || needle || '%' escape '\'
    )
    and (
      coalesce(filter, 'all') in ('all', '')
      or coalesce(v.payload->'tags', '[]'::jsonb) ? filter
    )
    and (
      cursor_published_at is null
      or cursor_id is null
      or (v.published_at, a.id) < (cursor_published_at, cursor_id)
    )
  order by v.published_at desc, a.id desc
  limit 20;
end;
$$;

create or replace function public.get_activity_detail(
  activity_id uuid,
  version_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  found_activity uuid;
  found_version uuid;
  found_number integer;
  found_payload jsonb;
  found_license text;
  found_at timestamptz;
  found_cover text;
  author text;
begin
  select a.id into found_activity
  from public.activities a
  where a.id = get_activity_detail.activity_id
    and a.distribution_state = 'public'
    and a.archived_at is null;
  if found_activity is null then
    return null;
  end if;
  select v.id, v.version_number, v.payload, v.license, v.published_at, v.attribution->>'authorDisplay', v.cover_path
    into found_version, found_number, found_payload, found_license, found_at, author, found_cover
  from public.activity_versions v
  where v.activity_id = found_activity
    and v.visibility = 'public'
    and (
      (get_activity_detail.version_id is null and v.id = (
        select current_version_id from public.activities where id = found_activity
      ))
      or v.id = get_activity_detail.version_id
    );
  if found_version is null then
    return null;
  end if;
  return jsonb_build_object(
    'activityId', found_activity,
    'versionId', found_version,
    'versionNumber', found_number,
    'payload', found_payload - 'cover',
    'license', found_license,
    'publishedAt', found_at,
    'authorDisplay', coalesce(author, 'Member'),
    'coverPath', coalesce(found_cover, '')
  );
end;
$$;

drop function if exists public.list_my_bookmarks();

create function public.list_my_bookmarks()
returns table (
  activity_id uuid,
  version_id uuid,
  title text,
  description text,
  author_display text,
  tags jsonb,
  cover text,
  published_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id,
    v.id,
    coalesce(nullif(trim(v.payload->>'title'), ''), 'Untitled activity'),
    coalesce(v.payload->>'description', ''),
    coalesce(p.display_name, 'Member'),
    coalesce(v.payload->'tags', '[]'::jsonb),
    coalesce(v.cover_path, ''),
    v.published_at
  from public.bookmarks b
  join public.activities a on a.id = b.activity_id
  join public.activity_versions v on v.id = a.current_version_id
  left join public.profiles p on p.id = a.owner_id
  where b.user_id = auth.uid()
    and a.distribution_state = 'public'
    and a.archived_at is null
    and v.visibility = 'public'
  order by b.created_at desc, a.id desc;
$$;

create function public.list_my_bookmark_ids()
returns table (activity_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select b.activity_id
  from public.bookmarks b
  join public.activities a on a.id = b.activity_id
  where b.user_id = auth.uid()
    and a.distribution_state = 'public'
    and a.archived_at is null
  order by b.created_at desc, b.activity_id desc;
$$;

create function public.list_covers_pending()
returns table (
  activity_id uuid,
  version_id uuid,
  cover text
)
language sql
stable
security definer
set search_path = public
as $$
  select a.id, v.id, v.payload->>'cover'
  from public.activities a
  join public.activity_versions v on v.id = a.current_version_id
  where a.owner_id = auth.uid()
    and a.distribution_state = 'public'
    and a.archived_at is null
    and v.cover_path is null
    and coalesce(v.payload->>'cover', '') ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$';
$$;

create function public.attach_activity_cover(version_id uuid, cover_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  activity uuid;
  existing text;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select a.owner_id, v.activity_id, v.cover_path
    into owner, activity, existing
  from public.activity_versions v
  join public.activities a on a.id = v.activity_id
  where v.id = attach_activity_cover.version_id;
  if owner is null or owner is distinct from uid then
    raise exception 'This activity could not be found.' using errcode = '42501';
  end if;
  if cover_path is null or cover_path !~ (
    '^' || activity::text || '/[0-9a-f-]{36}\.(webp|png|jpe?g)$'
  ) then
    raise exception 'The cover picture could not be stored.' using errcode = '22023';
  end if;
  if existing is not null then
    if existing = attach_activity_cover.cover_path then
      return;
    end if;
    raise exception 'A published record cannot change.' using errcode = '55000';
  end if;
  perform set_config('jellymove.attaching_cover', 'on', true);
  update public.activity_versions
  set cover_path = attach_activity_cover.cover_path,
      payload = payload - 'cover'
  where id = attach_activity_cover.version_id;
end;
$$;

create function public.owns_cover_target(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.activities a
    where a.owner_id = auth.uid()
      and object_name ~ (
        '^' || a.id::text || '/[0-9a-f-]{36}\.(webp|png|jpe?g)$'
      )
  );
$$;

revoke all on function public.publish_activity(uuid, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.list_public_activities(text, text, timestamptz, uuid) from public;
revoke all on function public.get_activity_detail(uuid, uuid) from public;
revoke all on function public.list_my_bookmarks() from public, anon;
revoke all on function public.list_my_bookmark_ids() from public, anon;
revoke all on function public.list_covers_pending() from public, anon;
revoke all on function public.attach_activity_cover(uuid, text) from public, anon;
revoke all on function public.owns_cover_target(text) from public;

grant execute on function public.publish_activity(uuid, integer, text, text, text) to authenticated;
grant execute on function public.list_public_activities(text, text, timestamptz, uuid) to anon, authenticated;
grant execute on function public.get_activity_detail(uuid, uuid) to anon, authenticated;
grant execute on function public.list_my_bookmarks() to authenticated;
grant execute on function public.list_my_bookmark_ids() to authenticated;
grant execute on function public.list_covers_pending() to authenticated;
grant execute on function public.attach_activity_cover(uuid, text) to authenticated;
grant execute on function public.owns_cover_target(text) to authenticated;

do $covers$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    return;
  end if;
  insert into storage.buckets (id, name, public)
  values ('covers', 'covers', true)
  on conflict (id) do update set public = true;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit'
  ) then
    update storage.buckets set file_size_limit = 524288 where id = 'covers';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types'
  ) then
    update storage.buckets
    set allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg']
    where id = 'covers';
  end if;
  execute 'drop policy if exists covers_public_read on storage.objects';
  execute 'create policy covers_public_read on storage.objects for select to public using (bucket_id = ''covers'')';
  execute 'drop policy if exists covers_owner_insert on storage.objects';
  execute 'create policy covers_owner_insert on storage.objects for insert to authenticated with check (bucket_id = ''covers'' and public.owns_cover_target(name))';
  execute 'drop policy if exists covers_owner_update on storage.objects';
  execute 'create policy covers_owner_update on storage.objects for update to authenticated using (bucket_id = ''covers'' and public.owns_cover_target(name))';
  execute 'drop policy if exists covers_owner_delete on storage.objects';
  execute 'create policy covers_owner_delete on storage.objects for delete to authenticated using (bucket_id = ''covers'' and public.owns_cover_target(name))';
end
$covers$;
