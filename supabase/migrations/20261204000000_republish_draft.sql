-- Withdraw clears the public snapshot. Publishing again stores the current draft
-- as a new version, including a retrained model or a changed movement mapping.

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
      current_version_id = null,
      updated_at = now()
  where id = unpublish_activity.activity_id;
end;
$$;
