-- A shared activity must name a joint rule for every movement.
-- The rule is relative to the player's own body. Captured poses stay off the snapshot.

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
  rules text[] := array[]::text[];
  rest_count integer := 0;
  playable integer := 0;
  note text;
  rule_id text;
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
      if movement ? 'rule' and jsonb_typeof(movement->'rule') <> 'null' then
        return 'Rest is the absence of the shared actions.';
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
    if coalesce(movement->'rule'->>'metric', '') not in ('raise-hand', 'lift-knee')
       or coalesce(movement->'rule'->>'side', '') not in ('left', 'right') then
      return 'Choose a shared action for every movement.';
    end if;
    rule_id := (movement->'rule'->>'metric') || ':' || (movement->'rule'->>'side');
    if rule_id = any (rules) then
      return 'Each movement needs a different shared action.';
    end if;
    rules := array_append(rules, rule_id);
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
