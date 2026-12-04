-- M3 private library. Drafts, profiles, and legacy import are writable
-- through the commands below. Published versions, lineage, bookmarks,
-- reports, and moderation are present and locked until a later milestone.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end
$$;

grant usage on schema public to anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id),
  current_version_id uuid,
  distribution_state text not null default 'private' check (distribution_state in ('private', 'public')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table public.activity_versions (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.activities (id),
  version_number integer not null check (version_number > 0),
  payload jsonb not null,
  license text not null,
  visibility text not null check (visibility in ('public', 'private')),
  published_at timestamptz not null default now(),
  attribution jsonb not null default '{}'::jsonb,
  content_hash text not null,
  unique (activity_id, version_number)
);

alter table public.activities
  add constraint activities_current_version_fk
  foreign key (current_version_id) references public.activity_versions (id);

create table public.activity_drafts (
  activity_id uuid primary key references public.activities (id) on delete cascade,
  base_version_id uuid references public.activity_versions (id),
  payload jsonb not null,
  draft_revision integer not null check (draft_revision > 0),
  updated_at timestamptz not null default now()
);

create table public.activity_lineage (
  child_activity_id uuid primary key references public.activities (id),
  source_version_id uuid not null references public.activity_versions (id),
  root_activity_id uuid not null references public.activities (id),
  source_author_display text not null check (char_length(source_author_display) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.bookmarks (
  user_id uuid not null references auth.users (id) on delete cascade,
  activity_id uuid not null references public.activities (id),
  created_at timestamptz not null default now(),
  primary key (user_id, activity_id)
);

create table public.activity_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id),
  target_version_id uuid not null references public.activity_versions (id),
  reason text not null check (reason in ('privacy', 'unsafe', 'copyright', 'abuse')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now()
);

create table public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users (id),
  target_version_id uuid references public.activity_versions (id),
  reason text not null check (char_length(reason) between 1 and 500),
  state text not null check (char_length(state) between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.command_requests (
  caller_id uuid not null references auth.users (id) on delete cascade,
  command text not null check (command in ('createDraft', 'importLegacy')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 80),
  request_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (caller_id, command, idempotency_key)
);

create table public.legacy_imports (
  owner_id uuid not null references auth.users (id) on delete cascade,
  legacy_id text not null check (legacy_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  activity_id uuid not null unique references public.activities (id),
  content_hash text not null,
  imported_at timestamptz not null default now(),
  primary key (owner_id, legacy_id)
);

create index activities_owner_idx on public.activities (owner_id);

create or replace function public.contains_private_key(node jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  child jsonb;
  entry record;
  forbidden text[] := array[
    'samples', 'vector', 'vectors', 'landmarks', 'landmark', 'image', 'video',
    'photo', 'participant', 'participantName', 'diagnosis',
    '__proto__', 'constructor', 'prototype'
  ];
begin
  if node is null then
    return false;
  end if;
  if jsonb_typeof(node) = 'object' then
    if exists (
      select 1 from jsonb_object_keys(node) as keys (key)
      where keys.key = any (forbidden)
    ) then
      return true;
    end if;
    for entry in select * from jsonb_each(node)
    loop
      if public.contains_private_key(entry.value) then
        return true;
      end if;
    end loop;
  elsif jsonb_typeof(node) = 'array' then
    for child in select value from jsonb_array_elements(node) as listed (value)
    loop
      if public.contains_private_key(child) then
        return true;
      end if;
    end loop;
  end if;
  return false;
end;
$$;

create or replace function public.payload_problem(payload jsonb)
returns text
language plpgsql
immutable
as $$
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    return 'This activity could not be read.';
  end if;
  if octet_length(payload::text) > 65536 then
    return 'This activity is too large.';
  end if;
  if payload->>'schemaVersion' is distinct from '1' then
    return 'This activity could not be read.';
  end if;
  if public.contains_private_key(payload) then
    return 'This activity contains information that cannot be shared.';
  end if;
  return null;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  name text := nullif(trim(meta->>'display_name'), '');
begin
  if name is null or name ~ '[<>]' or name ~* 'https?://' then
    name := 'Member';
  end if;
  insert into public.profiles (id, display_name)
  values (new.id, left(name, 80))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.owner_is_immutable()
returns trigger
language plpgsql
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'The owner of an activity cannot change.';
  end if;
  return new;
end;
$$;

create trigger activities_owner_immutable
  before update on public.activities
  for each row execute function public.owner_is_immutable();

create or replace function public.current_version_belongs()
returns trigger
language plpgsql
as $$
declare
  version_activity uuid;
begin
  if new.current_version_id is null then
    return new;
  end if;
  select activity_id into version_activity
  from public.activity_versions
  where id = new.current_version_id;
  if version_activity is distinct from new.id then
    raise exception 'The published version does not belong to this activity.';
  end if;
  return new;
end;
$$;

create trigger activities_current_version_belongs
  before insert or update on public.activities
  for each row execute function public.current_version_belongs();

create or replace function public.reject_immutable_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'A published record cannot change.';
end;
$$;

create trigger activity_versions_immutable
  before update or delete on public.activity_versions
  for each row execute function public.reject_immutable_change();

create trigger activity_lineage_immutable
  before update or delete on public.activity_lineage
  for each row execute function public.reject_immutable_change();

create trigger moderation_actions_append_only
  before update or delete on public.moderation_actions
  for each row execute function public.reject_immutable_change();

create or replace function public.create_draft(payload jsonb, idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  problem text;
  digest text;
  existing public.command_requests%rowtype;
  new_id uuid;
  result jsonb;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'This activity could not be saved.' using errcode = '22023';
  end if;
  problem := public.payload_problem(payload);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  digest := md5(payload::text);
  select * into existing
  from public.command_requests
  where caller_id = uid and command = 'createDraft' and command_requests.idempotency_key = create_draft.idempotency_key;
  if found then
    if existing.request_hash is distinct from digest then
      raise exception 'This request does not match the earlier one.' using errcode = '40001';
    end if;
    return existing.result;
  end if;
  insert into public.activities (owner_id) values (uid) returning id into new_id;
  insert into public.activity_drafts (activity_id, payload, draft_revision)
  values (new_id, payload, 1);
  result := jsonb_build_object('activityId', new_id, 'draftRevision', 1);
  insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
  values (uid, 'createDraft', idempotency_key, digest, result);
  return result;
end;
$$;

create or replace function public.import_legacy(legacy_id text, payload jsonb, idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  problem text;
  digest text;
  prior public.legacy_imports%rowtype;
  existing_command public.command_requests%rowtype;
  new_id uuid;
  revision integer;
  result jsonb;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if legacy_id is null or legacy_id !~ '^[A-Za-z0-9_-]{1,80}$' then
    raise exception 'This activity could not be read.' using errcode = '22023';
  end if;
  if idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'This activity could not be saved.' using errcode = '22023';
  end if;
  problem := public.payload_problem(payload);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  digest := md5(payload::text);
  select * into existing_command
  from public.command_requests
  where caller_id = uid and command = 'importLegacy' and command_requests.idempotency_key = import_legacy.idempotency_key;
  if found then
    if existing_command.request_hash is distinct from digest then
      raise exception 'This request does not match the earlier one.' using errcode = '40001';
    end if;
    return existing_command.result;
  end if;
  select * into prior
  from public.legacy_imports
  where owner_id = uid and legacy_imports.legacy_id = import_legacy.legacy_id;
  if found then
    if prior.content_hash is distinct from digest then
      raise exception 'This activity was already brought in with different content.' using errcode = '40001';
    end if;
    select draft_revision into revision from public.activity_drafts where activity_id = prior.activity_id;
    result := jsonb_build_object('activityId', prior.activity_id, 'draftRevision', revision);
    insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
    values (uid, 'importLegacy', idempotency_key, digest, result);
    return result;
  end if;
  insert into public.activities (owner_id) values (uid) returning id into new_id;
  insert into public.activity_drafts (activity_id, payload, draft_revision)
  values (new_id, payload, 1);
  insert into public.legacy_imports (owner_id, legacy_id, activity_id, content_hash)
  values (uid, legacy_id, new_id, digest);
  result := jsonb_build_object('activityId', new_id, 'draftRevision', 1);
  insert into public.command_requests (caller_id, command, idempotency_key, request_hash, result)
  values (uid, 'importLegacy', idempotency_key, digest, result);
  return result;
end;
$$;

create or replace function public.save_draft(
  activity_id uuid,
  expected_draft_revision integer,
  payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  problem text;
  owner uuid;
  current_revision integer;
  next_revision integer;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  problem := public.payload_problem(payload);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  select a.owner_id, d.draft_revision
    into owner, current_revision
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  where d.activity_id = save_draft.activity_id
  for update of d;
  if owner is null or owner is distinct from uid then
    raise exception 'This draft could not be found.' using errcode = '42501';
  end if;
  if current_revision is distinct from expected_draft_revision then
    raise exception 'This draft was saved somewhere else. Reload it before saving again.' using errcode = '40001';
  end if;
  update public.activity_drafts
  set payload = save_draft.payload,
      draft_revision = draft_revision + 1,
      updated_at = now()
  where activity_drafts.activity_id = save_draft.activity_id
  returning draft_revision into next_revision;
  update public.activities set updated_at = now() where id = save_draft.activity_id;
  return jsonb_build_object('activityId', save_draft.activity_id, 'draftRevision', next_revision);
end;
$$;

create or replace function public.list_my_drafts()
returns table (
  activity_id uuid,
  draft_revision integer,
  payload jsonb,
  updated_at timestamptz,
  legacy_id text
)
language sql
stable
security definer
set search_path = public
as $$
  select d.activity_id, d.draft_revision, d.payload, d.updated_at, i.legacy_id
  from public.activity_drafts d
  join public.activities a on a.id = d.activity_id
  left join public.legacy_imports i on i.activity_id = d.activity_id and i.owner_id = auth.uid()
  where a.owner_id = auth.uid()
  order by d.updated_at desc, d.activity_id desc;
$$;

revoke all on function public.contains_private_key(jsonb) from public;
revoke all on function public.payload_problem(jsonb) from public;
revoke all on function public.handle_new_user() from public;
revoke all on function public.owner_is_immutable() from public;
revoke all on function public.current_version_belongs() from public;
revoke all on function public.reject_immutable_change() from public;
revoke all on function public.create_draft(jsonb, text) from public;
revoke all on function public.import_legacy(text, jsonb, text) from public;
revoke all on function public.save_draft(uuid, integer, jsonb) from public;
revoke all on function public.list_my_drafts() from public;

grant execute on function public.create_draft(jsonb, text) to authenticated;
grant execute on function public.import_legacy(text, jsonb, text) to authenticated;
grant execute on function public.save_draft(uuid, integer, jsonb) to authenticated;
grant execute on function public.list_my_drafts() to authenticated;

revoke all on table
  public.profiles,
  public.activities,
  public.activity_versions,
  public.activity_drafts,
  public.activity_lineage,
  public.bookmarks,
  public.activity_reports,
  public.moderation_actions,
  public.command_requests,
  public.legacy_imports
from public, anon, authenticated;

grant select on table public.profiles to anon, authenticated;
grant update (display_name) on table public.profiles to authenticated;
grant select on table public.activities to authenticated;
grant select on table public.activity_versions to anon, authenticated;
grant select on table public.activity_drafts to authenticated;
grant select on table public.command_requests to authenticated;
grant select on table public.legacy_imports to authenticated;

alter table public.profiles enable row level security;
alter table public.profiles force row level security;
alter table public.activities enable row level security;
alter table public.activities force row level security;
alter table public.activity_versions enable row level security;
alter table public.activity_versions force row level security;
alter table public.activity_drafts enable row level security;
alter table public.activity_drafts force row level security;
alter table public.activity_lineage enable row level security;
alter table public.activity_lineage force row level security;
alter table public.bookmarks enable row level security;
alter table public.bookmarks force row level security;
alter table public.activity_reports enable row level security;
alter table public.activity_reports force row level security;
alter table public.moderation_actions enable row level security;
alter table public.moderation_actions force row level security;
alter table public.command_requests enable row level security;
alter table public.command_requests force row level security;
alter table public.legacy_imports enable row level security;
alter table public.legacy_imports force row level security;

create policy profiles_select on public.profiles
  for select to anon, authenticated
  using (true);

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy activities_select_visible on public.activities
  for select to authenticated
  using (
    owner_id = auth.uid()
    or (distribution_state = 'public' and archived_at is null)
  );

create policy versions_select_public on public.activity_versions
  for select to anon, authenticated
  using (visibility = 'public');

create policy drafts_select_own on public.activity_drafts
  for select to authenticated
  using (
    exists (
      select 1 from public.activities as activity
      where activity.id = activity_id and activity.owner_id = auth.uid()
    )
  );

create policy commands_select_own on public.command_requests
  for select to authenticated
  using (caller_id = auth.uid());

create policy imports_select_own on public.legacy_imports
  for select to authenticated
  using (owner_id = auth.uid());
