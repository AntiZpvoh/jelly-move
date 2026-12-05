-- A signed-in person can save someone else's public activity as a private draft.
-- The copy keeps the published pose model and cannot be published.

alter table public.activities
  add column source_version_id uuid references public.activity_versions (id) on delete set null;

alter table public.activities
  add column copied boolean not null default false;

do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'command_requests'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%command%';
  if constraint_name is not null then
    execute format('alter table public.command_requests drop constraint %I', constraint_name);
  end if;
end
$$;

alter table public.command_requests
  add constraint command_requests_command_check
  check (command in ('createDraft', 'importLegacy', 'publishActivity', 'copyPublicActivity'));

create or replace function public.publish_activity(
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
  is_copy boolean;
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
  select a.owner_id, a.copied, d.payload, d.draft_revision
    into owner, is_copy, draft_payload, current_revision
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  where d.activity_id = publish_activity.activity_id
  for update of d, a;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  if is_copy then
    raise exception 'This copy stays in your library.' using errcode = '42501';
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

create function public.copy_public_activity(
  activity_id uuid,
  legacy_id text,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  source_id uuid;
  source_payload jsonb;
  problem text;
  digest text;
  existing_command public.command_requests%rowtype;
  new_id uuid;
  result jsonb;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if legacy_id is null or legacy_id !~ '^[A-Za-z0-9_-]{1,80}$' then
    raise exception 'This activity could not be saved.' using errcode = '22023';
  end if;
  if idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'This activity could not be saved.' using errcode = '22023';
  end if;
  select a.owner_id, v.id, v.payload
    into owner, source_id, source_payload
  from public.activities a
  join public.activity_versions v on v.id = a.current_version_id
  where a.id = copy_public_activity.activity_id
    and a.distribution_state = 'public'
    and a.archived_at is null
    and v.visibility = 'public';
  if source_id is null then
    raise exception 'This activity could not be found.' using errcode = '42501';
  end if;
  if owner is not distinct from uid then
    raise exception 'This activity is already in your library.' using errcode = '42501';
  end if;
  problem := public.payload_problem(source_payload);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  digest := md5(source_id::text || '|' || legacy_id || '|' || source_payload::text);
  select * into existing_command
  from public.command_requests
  where caller_id = uid
    and command = 'copyPublicActivity'
    and command_requests.idempotency_key = copy_public_activity.idempotency_key;
  if found then
    if existing_command.request_hash is distinct from digest then
      raise exception 'This request does not match the earlier one.' using errcode = '40001';
    end if;
    return existing_command.result;
  end if;
  if exists (
    select 1 from public.legacy_imports
    where owner_id = uid and legacy_imports.legacy_id = copy_public_activity.legacy_id
  ) then
    raise exception 'This activity could not be saved.' using errcode = '40001';
  end if;
  insert into public.activities (owner_id, source_version_id, copied)
  values (uid, source_id, true)
  returning id into new_id;
  insert into public.activity_drafts (activity_id, payload, draft_revision)
  values (new_id, source_payload, 1);
  insert into public.legacy_imports (owner_id, legacy_id, activity_id, content_hash)
  values (uid, legacy_id, new_id, digest);
  result := jsonb_build_object('activityId', new_id, 'draftRevision', 1);
  insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
  values (uid, 'copyPublicActivity', idempotency_key, digest, result);
  return result;
end;
$$;

drop function if exists public.list_my_drafts();

create function public.list_my_drafts()
returns table (
  activity_id uuid,
  draft_revision integer,
  payload jsonb,
  updated_at timestamptz,
  legacy_id text,
  distribution_state text,
  copied boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    d.activity_id,
    d.draft_revision,
    d.payload,
    d.updated_at,
    i.legacy_id,
    a.distribution_state,
    a.copied
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  left join public.legacy_imports i on i.activity_id = d.activity_id and i.owner_id = auth.uid()
  where a.owner_id = auth.uid()
  order by d.updated_at desc, d.activity_id desc;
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
  found_owner uuid;
  found_version uuid;
  found_number integer;
  found_payload jsonb;
  found_license text;
  found_at timestamptz;
  found_cover text;
  author text;
begin
  select a.id, a.owner_id into found_activity, found_owner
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
    'coverPath', coalesce(found_cover, ''),
    'owned', found_owner is not distinct from auth.uid()
  );
end;
$$;

revoke all on function public.copy_public_activity(uuid, text, text) from public, anon, authenticated;
revoke all on function public.list_my_drafts() from public, anon, authenticated;
grant execute on function public.copy_public_activity(uuid, text, text) to authenticated;
grant execute on function public.list_my_drafts() to authenticated;
