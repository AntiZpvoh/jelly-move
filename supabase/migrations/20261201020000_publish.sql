-- M4 publish. A public version is an immutable snapshot of the draft.
-- Captured poses are not part of that snapshot. Remix and reports stay closed.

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
  check (command in ('createDraft', 'importLegacy', 'publishActivity'));

create index activity_versions_published_idx
  on public.activity_versions (published_at desc, activity_id);

create or replace function public.publish_problem(payload jsonb)
returns text
language plpgsql
immutable
as $$
declare
  problem text;
  movement jsonb;
  title text;
  names text[] := array[]::text[];
  rest_count integer := 0;
  playable integer := 0;
  note text;
begin
  problem := public.payload_problem(payload);
  if problem is not null then
    return problem;
  end if;
  title := trim(coalesce(payload->>'title', ''));
  if char_length(title) < 1 or char_length(title) > 100 then
    return 'Give the activity a name.';
  end if;
  if char_length(coalesce(payload->>'description', '')) > 1000
     or char_length(coalesce(payload->>'instructions', '')) > 4000 then
    return 'Use fewer words.';
  end if;
  if payload ? 'tags' and (
    jsonb_typeof(payload->'tags') <> 'array'
    or exists (
      select 1
      from jsonb_array_elements_text(payload->'tags') as tag(value)
      where tag.value not in ('upper-limb', 'lower-limb', 'seated', 'standing', 'soft-synth')
    )
  ) then
    return 'This activity could not be read.';
  end if;
  if jsonb_typeof(payload->'movements') <> 'array' then
    return 'This activity could not be read.';
  end if;
  for movement in select value from jsonb_array_elements(payload->'movements') as listed(value)
  loop
    if movement->>'id' = 'rest' then
      rest_count := rest_count + 1;
      if movement->'output' is distinct from 'null'::jsonb then
        return 'Rest stays silent.';
      end if;
      continue;
    end if;
    if nullif(trim(coalesce(movement->>'name', '')), '') is null then
      return 'Every movement needs a name.';
    end if;
    if lower(trim(movement->>'name')) = 'rest'
       or lower(trim(movement->>'name')) = any (names) then
      return 'Each movement needs its own name.';
    end if;
    names := array_append(names, lower(trim(movement->>'name')));
    if jsonb_typeof(movement->'output') <> 'object'
       or jsonb_typeof(movement->'output'->'notes') <> 'array'
       or jsonb_array_length(movement->'output'->'notes') < 1
       or jsonb_array_length(movement->'output'->'notes') > 3 then
      return 'Give every movement a sound.';
    end if;
    for note in select value from jsonb_array_elements_text(movement->'output'->'notes') as listed(value)
    loop
      if note !~ '^[CDEGA][3-5]$' then
        return 'Give every movement a sound.';
      end if;
    end loop;
    playable := playable + 1;
  end loop;
  if rest_count <> 1 then
    return 'An activity needs one resting pose.';
  end if;
  if playable < 1 then
    return 'Add one movement the participant can do.';
  end if;
  return null;
end;
$$;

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
  select v.id, v.version_number, v.payload, v.license, v.published_at, v.attribution->>'authorDisplay'
    into found_version, found_number, found_payload, found_license, found_at, author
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
    'payload', found_payload,
    'license', found_license,
    'publishedAt', found_at,
    'authorDisplay', coalesce(author, 'Member')
  );
end;
$$;

create or replace function public.list_my_published()
returns table (
  activity_id uuid,
  version_id uuid,
  version_number integer,
  title text,
  published_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select a.id, v.id, v.version_number,
         coalesce(nullif(trim(v.payload->>'title'), ''), 'Untitled activity'),
         v.published_at
  from public.activities a
  join public.activity_versions v on v.id = a.current_version_id
  where a.owner_id = auth.uid()
    and a.distribution_state = 'public'
    and a.archived_at is null
    and v.visibility = 'public'
  order by v.published_at desc, a.id desc;
$$;

create or replace function public.set_bookmark(activity_id uuid, saved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  visible boolean;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if saved then
    select exists (
      select 1 from public.activities a
      where a.id = set_bookmark.activity_id
        and a.distribution_state = 'public'
        and a.archived_at is null
    ) into visible;
    if not visible then
      raise exception 'This activity could not be found.' using errcode = '42501';
    end if;
    insert into public.bookmarks (user_id, activity_id)
    values (uid, set_bookmark.activity_id)
    on conflict do nothing;
  else
    delete from public.bookmarks
    where user_id = uid and bookmarks.activity_id = set_bookmark.activity_id;
  end if;
end;
$$;

create or replace function public.list_my_bookmarks()
returns table (
  activity_id uuid,
  version_id uuid,
  title text,
  author_display text,
  published_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select a.id, v.id,
         coalesce(nullif(trim(v.payload->>'title'), ''), 'Untitled activity'),
         coalesce(p.display_name, 'Member'),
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

revoke all on function public.publish_problem(jsonb) from public;
revoke all on function public.publish_activity(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.list_public_activities(text, text, timestamptz, uuid) from public;
revoke all on function public.get_activity_detail(uuid, uuid) from public;
revoke all on function public.list_my_published() from public, anon, authenticated;
revoke all on function public.set_bookmark(uuid, boolean) from public, anon, authenticated;
revoke all on function public.list_my_bookmarks() from public, anon, authenticated;

grant execute on function public.publish_activity(uuid, integer, text, text) to authenticated;
grant execute on function public.list_public_activities(text, text, timestamptz, uuid) to anon, authenticated;
grant execute on function public.get_activity_detail(uuid, uuid) to anon, authenticated;
grant execute on function public.list_my_published() to authenticated;
grant execute on function public.set_bookmark(uuid, boolean) to authenticated;
grant execute on function public.list_my_bookmarks() to authenticated;
