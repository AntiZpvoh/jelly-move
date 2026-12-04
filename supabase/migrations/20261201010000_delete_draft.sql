-- Removing a private draft deletes that account's copy only.
-- A published activity is left in place. The device library is untouched.

create or replace function public.delete_draft(activity_id uuid)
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
  if exists (
    select 1 from public.activity_versions v where v.activity_id = delete_draft.activity_id
  ) or exists (
    select 1 from public.activity_lineage l
    where l.child_activity_id = delete_draft.activity_id
       or l.root_activity_id = delete_draft.activity_id
  ) then
    raise exception 'A published activity stays in the account.' using errcode = '42501';
  end if;
  delete from public.legacy_imports
  where legacy_imports.activity_id = delete_draft.activity_id
    and legacy_imports.owner_id = uid;
  delete from public.activities where id = delete_draft.activity_id;
end;
$$;

revoke all on function public.delete_draft(uuid) from public, anon, authenticated;
grant execute on function public.delete_draft(uuid) to authenticated;
