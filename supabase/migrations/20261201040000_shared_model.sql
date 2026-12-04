-- A shared activity carries the trained pose model and its cover.
-- The model is one centroid for each movement. Raw capture rows stay off the snapshot.

create or replace function public.publish_problem(payload jsonb)
returns text
language plpgsql
immutable
as $$
declare
  problem text;
  movement jsonb;
  model jsonb;
  title text;
  names text[] := array[]::text[];
  rest_count integer := 0;
  playable integer := 0;
  note text;
  centroid jsonb;
  mean_value jsonb;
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
  if payload ? 'cover' and coalesce(payload->>'cover', '') <> '' then
    if char_length(payload->>'cover') > 9000
       or payload->>'cover' !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$' then
      return 'Use a smaller picture.';
    end if;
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
  model := payload->'recognition'->'model';
  if jsonb_typeof(model) <> 'object'
     or jsonb_typeof(model->'centroids') <> 'array'
     or jsonb_typeof(model->'maxDistance') <> 'number'
     or (model->>'maxDistance')::numeric <= 0 then
    return 'Teach the movements before sharing.';
  end if;
  for movement in select value from jsonb_array_elements(payload->'movements') as listed(value)
  loop
    centroid := null;
    select value into centroid
    from jsonb_array_elements(model->'centroids') as listed(value)
    where value->>'id' = movement->>'id'
    limit 1;
    if centroid is null
       or jsonb_typeof(centroid->'mean') <> 'array'
       or jsonb_array_length(centroid->'mean') <> 52 then
      return 'Teach the movements before sharing.';
    end if;
    for mean_value in select value from jsonb_array_elements(centroid->'mean') as listed(value)
    loop
      if jsonb_typeof(mean_value) <> 'number' then
        return 'This activity could not be read.';
      end if;
    end loop;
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

drop function if exists public.list_public_activities(text, text, timestamptz, uuid);

create function public.list_public_activities(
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
    case
      when char_length(coalesce(v.payload->>'cover', '')) <= 9000
       and coalesce(v.payload->>'cover', '') ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$'
      then v.payload->>'cover'
      else ''
    end,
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

revoke all on function public.list_public_activities(text, text, timestamptz, uuid) from public;
grant execute on function public.list_public_activities(text, text, timestamptz, uuid) to anon, authenticated;
