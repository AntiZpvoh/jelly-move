-- Account deletion may remove published versions. Ordinary edits still cannot.
-- A custom setting is used because session_replication_role is superuser-only.

create or replace function public.reject_immutable_change()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and current_setting('jellymove.deleting_account', true) = 'on' then
    return old;
  end if;
  raise exception 'A published record cannot change.';
end;
$$;

create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ids uuid[];
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;

  select coalesce(array_agg(a.id), '{}') into ids
  from public.activities a
  where a.owner_id = uid;

  perform set_config('jellymove.deleting_account', 'on', true);

  delete from public.bookmarks where user_id = uid or activity_id = any(ids);
  delete from public.activity_reports
  where reporter_id = uid
     or target_version_id in (
       select v.id from public.activity_versions v where v.activity_id = any(ids)
     );
  delete from public.moderation_actions
  where actor_id = uid
     or target_version_id in (
       select v.id from public.activity_versions v where v.activity_id = any(ids)
     );
  delete from public.activity_lineage
  where child_activity_id = any(ids)
     or root_activity_id = any(ids)
     or source_version_id in (
       select v.id from public.activity_versions v where v.activity_id = any(ids)
     );
  update public.activities set current_version_id = null where id = any(ids);
  delete from public.activity_drafts where activity_id = any(ids);
  delete from public.activity_versions where activity_id = any(ids);
  delete from public.legacy_imports where owner_id = uid or activity_id = any(ids);
  delete from public.activities where owner_id = uid;
  delete from public.command_requests where caller_id = uid;
  delete from public.profiles where id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_account() from public, anon, authenticated;
grant execute on function public.delete_account() to authenticated;
