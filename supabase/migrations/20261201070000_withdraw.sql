-- The owner withdraws a shared activity. The visible word is withdraw.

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
    raise exception 'Withdraw this activity before deleting it.' using errcode = '42501';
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
