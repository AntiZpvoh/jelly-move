-- A Google account stores its name as full_name or name, not display_name.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  name text := coalesce(
    nullif(trim(meta->>'display_name'), ''),
    nullif(trim(meta->>'full_name'), ''),
    nullif(trim(meta->>'name'), '')
  );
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
