-- Saved activities use the same card fields as Explore.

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
    case
      when char_length(coalesce(v.payload->>'cover', '')) <= 48000
       and coalesce(v.payload->>'cover', '') ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$'
      then v.payload->>'cover'
      else ''
    end,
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

revoke all on function public.list_my_bookmarks() from public, anon;
grant execute on function public.list_my_bookmarks() to authenticated;
