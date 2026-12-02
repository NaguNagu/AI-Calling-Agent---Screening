-- SymphoKural — Platform console: the product owner manages client companies
-- (subscribers), their plans and their calling credits.
-- Platform admins see company-level numbers only, never a company's candidates or calls.

begin;

-- 1. Who runs the platform -------------------------------------------------------

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
-- No policies: only the functions below (and the server) read this table.

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins p where p.user_id = (select auth.uid()))
$$;

-- 2. Company plan, status and calling credits --------------------------------------

alter table public.workspaces add column if not exists status text not null default 'active';
alter table public.workspaces drop constraint if exists workspaces_status_check;
alter table public.workspaces add constraint workspaces_status_check check (status in ('active', 'suspended'));
alter table public.workspaces add column if not exists plan text not null default 'trial';
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces add constraint workspaces_plan_check check (plan in ('trial', 'starter', 'growth', 'enterprise'));
alter table public.workspaces add column if not exists contact_email text;

-- Every credit change is a row, so there is always a full history. Minutes can be negative (corrections).
create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  minutes numeric(12, 2) not null check (minutes <> 0),
  note text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists credit_ledger_workspace_id_idx on public.credit_ledger(workspace_id);
alter table public.credit_ledger enable row level security;
drop policy if exists "members read their credit history" on public.credit_ledger;
create policy "members read their credit history" on public.credit_ledger for select to authenticated using (public.is_workspace_member(workspace_id));

-- Owners may be invited too (by the platform admin, when a company is set up).
alter table public.workspace_invites drop constraint if exists workspace_invites_role_check;
alter table public.workspace_invites add constraint workspace_invites_role_check check (role in ('owner', 'admin', 'recruiter'));

-- Platform admins don't get to rename or edit companies through the normal workspace rules.
-- Owners/admins of a company may not change its plan or status themselves.
create or replace function public.tg_workspace_protect_billing()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.status is distinct from old.status or new.plan is distinct from old.plan) and not public.is_platform_admin()
     and (select auth.uid()) is not null then
    raise exception 'Only the SymphoKural team can change a plan or status';
  end if;
  return new;
end $$;
drop trigger if exists workspace_protect_billing on public.workspaces;
create trigger workspace_protect_billing before update on public.workspaces for each row execute function public.tg_workspace_protect_billing();

-- 3. Balance: credits given minus minutes used ------------------------------------

create or replace function public.workspace_credit_balance(ws uuid)
returns table (status text, plan text, credits numeric, used numeric, balance numeric)
language sql stable security definer set search_path = '' as $$
  select w.status, w.plan,
         coalesce((select sum(l.minutes) from public.credit_ledger l where l.workspace_id = w.id), 0),
         coalesce((select sum(u.minutes) from public.usage_events u where u.workspace_id = w.id), 0),
         coalesce((select sum(l.minutes) from public.credit_ledger l where l.workspace_id = w.id), 0)
           - coalesce((select sum(u.minutes) from public.usage_events u where u.workspace_id = w.id), 0)
  from public.workspaces w
  where w.id = ws and (public.is_workspace_member(ws) or public.is_platform_admin() or (select auth.role()) = 'service_role')
$$;

-- 4. Platform console actions (platform admins only) --------------------------------

create or replace function public.admin_companies()
returns table (id uuid, name text, status text, plan text, contact_email text, created_at timestamptz,
               owner_email text, pending_owner_email text, members integer, campaigns integer, contacts integer,
               calls integer, credits numeric, used numeric, balance numeric, last_call_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  return query
  select w.id, w.name, w.status, w.plan, w.contact_email, w.created_at,
    (select u.email::text from public.workspace_members m join auth.users u on u.id = m.user_id where m.workspace_id = w.id and m.role = 'owner' order by m.created_at limit 1),
    (select i.email from public.workspace_invites i where i.workspace_id = w.id and i.role = 'owner' and i.accepted_at is null order by i.created_at desc limit 1),
    (select count(*)::int from public.workspace_members m where m.workspace_id = w.id),
    (select count(*)::int from public.campaigns c where c.workspace_id = w.id),
    (select count(*)::int from public.candidates c where c.workspace_id = w.id),
    (select count(*)::int from public.calls c where c.workspace_id = w.id),
    b.credits, b.used, b.balance,
    (select max(c.created_at) from public.calls c where c.workspace_id = w.id)
  from public.workspaces w cross join lateral public.workspace_credit_balance(w.id) b
  order by w.created_at desc;
end $$;

create or replace function public.admin_create_company(company_name text, company_plan text, opening_minutes numeric, company_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  insert into public.workspaces (name, plan, contact_email, created_by)
    values (btrim(company_name), coalesce(nullif(company_plan, ''), 'trial'), nullif(lower(btrim(coalesce(company_email, ''))), ''), (select auth.uid()))
    returning id into ws;
  if coalesce(opening_minutes, 0) <> 0 then
    insert into public.credit_ledger (workspace_id, minutes, note) values (ws, opening_minutes, 'Opening credits');
  end if;
  return ws;
end $$;

create or replace function public.admin_add_credits(ws uuid, add_minutes numeric, credit_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  if coalesce(add_minutes, 0) = 0 then raise exception 'Enter the number of minutes'; end if;
  insert into public.credit_ledger (workspace_id, minutes, note) values (ws, add_minutes, nullif(btrim(coalesce(credit_note, '')), ''));
end $$;

create or replace function public.admin_update_company(ws uuid, company_name text, company_plan text, company_status text, company_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  update public.workspaces set
    name = coalesce(nullif(btrim(company_name), ''), name),
    plan = coalesce(nullif(company_plan, ''), plan),
    status = coalesce(nullif(company_status, ''), status),
    contact_email = nullif(lower(btrim(coalesce(company_email, ''))), ''),
    updated_at = now()
  where id = ws;
end $$;

create or replace function public.admin_credit_history(ws uuid)
returns table (id uuid, minutes numeric, note text, created_at timestamptz, created_by_email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  return query select l.id, l.minutes, l.note, l.created_at, u.email::text
    from public.credit_ledger l left join auth.users u on u.id = l.created_by
    where l.workspace_id = ws order by l.created_at desc;
end $$;

-- Deletes a company and everything in it. The console asks the admin to type the company name first.
create or replace function public.admin_delete_company(ws uuid, confirm_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform admins only'; end if;
  if not exists (select 1 from public.workspaces where id = ws and name = confirm_name) then
    raise exception 'The name you typed doesn''t match the company name';
  end if;
  delete from public.workspaces where id = ws;
end $$;

revoke all on function public.is_platform_admin(), public.workspace_credit_balance(uuid), public.admin_companies(),
  public.admin_create_company(text, text, numeric, text), public.admin_add_credits(uuid, numeric, text),
  public.admin_update_company(uuid, text, text, text, text), public.admin_credit_history(uuid),
  public.admin_delete_company(uuid, text) from public, anon;
grant execute on function public.is_platform_admin(), public.workspace_credit_balance(uuid), public.admin_companies(),
  public.admin_create_company(text, text, numeric, text), public.admin_add_credits(uuid, numeric, text),
  public.admin_update_company(uuid, text, text, text, text), public.admin_credit_history(uuid),
  public.admin_delete_company(uuid, text) to authenticated;
grant execute on function public.workspace_credit_balance(uuid) to service_role;
grant select on public.credit_ledger to authenticated;
grant all on public.credit_ledger, public.platform_admins to service_role;
revoke all on public.platform_admins from anon, authenticated;
revoke insert, update, delete on public.credit_ledger from anon, authenticated;

-- 5. The product owner ---------------------------------------------------------------

-- Make the product owner a platform admin once their account exists (replace the email):
--   insert into public.platform_admins (user_id)
--     select id from auth.users where lower(email) = 'owner@your-domain.com' on conflict do nothing;

-- Existing company: free trial minutes so calling keeps working (adjustable in the console).
insert into public.credit_ledger (workspace_id, minutes, note, created_by)
  select w.id, 100, 'Trial credits (existing workspace)', null from public.workspaces w
  where not exists (select 1 from public.credit_ledger l where l.workspace_id = w.id);

commit;
