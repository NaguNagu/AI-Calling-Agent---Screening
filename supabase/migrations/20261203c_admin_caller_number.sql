-- Lets the SymphoKural team choose which of a company's numbers it calls from
-- (companies can also choose themselves in Settings). Numbers stay unique: one number, one company.
create or replace function public.admin_set_caller_number(ws uuid, number_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Only the SymphoKural team can do this'; end if;
  update public.workspaces set caller_number_id = number_id, updated_at = now() where id = ws;
end $$;
revoke execute on function public.admin_set_caller_number(uuid, uuid) from public, anon;
grant execute on function public.admin_set_caller_number(uuid, uuid) to authenticated;
