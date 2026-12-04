-- The owner can take a shared activity out of Explore.
-- The draft stays. Publishing the same draft again makes it public.

create or replace function public.publish_activity(
  activity_id uuid,
  expected_draft_revision integer,
  license text,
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
  draft_payload jsonb;
  current_revision integer;
  problem text;
  digest text;
  content_digest text;
  existing_command public.command_requests%rowtype;
  current_version uuid;
  current_number integer;
  current_hash text;
  current_license text;
  next_number integer;
  new_version uuid;
  next_revision integer;
  author text;
  result jsonb;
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
  select a.owner_id, d.payload, d.draft_revision
    into owner, draft_payload, current_revision
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  where d.activity_id = publish_activity.activity_id
  for update of d, a;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  digest := md5(license || '|' || expected_draft_revision::text || '|' || draft_payload::text);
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
  content_digest := md5(draft_payload::text);
  select v.id, v.version_number, v.content_hash, v.license
    into current_version, current_number, current_hash, current_license
  from public.activities a
  join public.activity_versions v on v.id = a.current_version_id
  where a.id = publish_activity.activity_id;
  if current_version is not null
     and current_hash = content_digest
     and current_license = publish_activity.license then
    update public.activities
    set distribution_state = 'public',
        updated_at = now()
    where id = publish_activity.activity_id;
    result := jsonb_build_object(
      'activityId', publish_activity.activity_id,
      'versionId', current_version,
      'versionNumber', current_number,
      'draftRevision', current_revision
    );
  else
    select coalesce(max(version_number), 0) + 1 into next_number
    from public.activity_versions
    where activity_versions.activity_id = publish_activity.activity_id;
    select display_name into author from public.profiles where id = uid;
    insert into public.activity_versions (
      activity_id, version_number, payload, license, visibility, attribution, content_hash
    ) values (
      publish_activity.activity_id,
      next_number,
      draft_payload,
      publish_activity.license,
      'public',
      jsonb_build_object('authorDisplay', coalesce(author, 'Member')),
      content_digest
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
  end if;
  insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
  values (uid, 'publishActivity', idempotency_key, digest, result);
  return result;
end;
$$;

create or replace function public.unpublish_activity(activity_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select a.owner_id into owner
  from public.activities a
  where a.id = unpublish_activity.activity_id
  for update;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  update public.activities
  set distribution_state = 'private',
      updated_at = now()
  where id = unpublish_activity.activity_id;
end;
$$;

create or replace function public.delete_draft(activity_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  state text;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select a.owner_id, a.distribution_state into owner, state
  from public.activities a
  where a.id = delete_draft.activity_id
  for update;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.activity_drafts d where d.activity_id = delete_draft.activity_id
  ) then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  if state = 'public' then
    raise exception 'Unpublish this activity before deleting it.' using errcode = '42501';
  end if;
  delete from public.legacy_imports
  where legacy_imports.activity_id = delete_draft.activity_id
    and legacy_imports.owner_id = uid;
  if exists (
    select 1 from public.activity_versions v where v.activity_id = delete_draft.activity_id
  ) or exists (
    select 1 from public.activity_lineage l
    where l.child_activity_id = delete_draft.activity_id
       or l.root_activity_id = delete_draft.activity_id
  ) then
    delete from public.activity_drafts where activity_drafts.activity_id = delete_draft.activity_id;
    return;
  end if;
  delete from public.activities where id = delete_draft.activity_id;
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
  distribution_state text
)
language sql
stable
security definer
set search_path = public
as $$
  select d.activity_id, d.draft_revision, d.payload, d.updated_at, i.legacy_id, a.distribution_state
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  left join public.legacy_imports i on i.activity_id = d.activity_id and i.owner_id = auth.uid()
  where a.owner_id = auth.uid()
  order by d.updated_at desc, d.activity_id desc;
$$;

revoke all on function public.unpublish_activity(uuid) from public, anon, authenticated;
revoke all on function public.list_my_drafts() from public;
grant execute on function public.unpublish_activity(uuid) to authenticated;
grant execute on function public.list_my_drafts() to authenticated;
