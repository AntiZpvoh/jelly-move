-- A shared activity can carry a guitar chord of up to six notes.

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
    if char_length(payload->>'cover') > 48000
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
       or jsonb_array_length(movement->'output'->'notes') > 6 then
      return 'Give every movement a sound.';
    end if;
    for note in select value from jsonb_array_elements_text(movement->'output'->'notes') as listed(value)
    loop
      if note !~ '^[A-G](#)?[2-5]$' then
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
