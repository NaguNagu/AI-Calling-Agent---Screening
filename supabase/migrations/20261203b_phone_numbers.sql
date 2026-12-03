-- Phone numbers per company, and which service places each company's calls.
--
-- * The SymphoKural team (platform admins) rents numbers and gives them to companies.
-- * A company's owner or admin picks which of its numbers to call from, any time.
-- * Calls go through Sarvam Voice Agents by default; the team can switch a company to Plivo.
-- * The Sarvam connection details (and its API key) are kept where only the server can read the key.

-- 1. Numbers ------------------------------------------------------------------------

create table if not exists public.phone_numbers (
  id uuid primary key default gen_random_uuid(),
  number text not null unique check (number ~ '^\+[1-9][0-9]{7,14}$'),
  provider text not null default 'sarvam' check (provider in ('sarvam', 'plivo')),
  sarvam_connection_id text,
  label text,
  workspace_id uuid references public.workspaces(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists phone_numbers_workspace_idx on public.phone_numbers(workspace_id);
alter table public.phone_numbers enable row level security;

drop policy if exists "platform admins manage numbers" on public.phone_numbers;
create policy "platform admins manage numbers" on public.phone_numbers for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());
drop policy if exists "members see their numbers" on public.phone_numbers;
create policy "members see their numbers" on public.phone_numbers for select to authenticated
  using (workspace_id is not null and public.is_workspace_member(workspace_id));

-- 2. Each company: calling service and chosen number --------------------------------

alter table public.workspaces add column if not exists call_provider text not null default 'sarvam';
alter table public.workspaces drop constraint if exists workspaces_call_provider_check;
alter table public.workspaces add constraint workspaces_call_provider_check check (call_provider in ('sarvam', 'plivo'));
alter table public.workspaces add column if not exists caller_number_id uuid references public.phone_numbers(id) on delete set null;

-- Companies already running campaigns were set up for Plivo; keep them there until the team switches them.
update public.workspaces w set call_provider = 'plivo' where exists (select 1 from public.campaigns c where c.workspace_id = w.id);

create or replace function public.tg_workspace_protect_billing()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.status is distinct from old.status or new.plan is distinct from old.plan or new.call_provider is distinct from old.call_provider)
     and not public.is_platform_admin() and (select auth.uid()) is not null then
    raise exception 'Only the SymphoKural team can change a plan, status or calling service';
  end if;
  if new.caller_number_id is distinct from old.caller_number_id and new.caller_number_id is not null
     and not exists (select 1 from public.phone_numbers n where n.id = new.caller_number_id and n.workspace_id = new.id) then
    raise exception 'That number isn’t assigned to this company';
  end if;
  return new;
end $$;

-- When a number is taken away from a company, stop that company using it.
create or replace function public.tg_phone_number_reassigned()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.workspace_id is not null and new.workspace_id is distinct from old.workspace_id then
    update public.workspaces set caller_number_id = null where id = old.workspace_id and caller_number_id = old.id;
  end if;
  new.updated_at = now();
  return new;
end $$;
drop trigger if exists phone_number_reassigned on public.phone_numbers;
create trigger phone_number_reassigned before update on public.phone_numbers for each row execute function public.tg_phone_number_reassigned();

-- A company's first number becomes its calling number automatically (after the row is saved).
create or replace function public.tg_phone_number_assigned()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is not null and (tg_op = 'INSERT' or new.workspace_id is distinct from old.workspace_id) then
    update public.workspaces set caller_number_id = new.id where id = new.workspace_id and caller_number_id is null;
  end if;
  return null;
end $$;
drop trigger if exists phone_number_added on public.phone_numbers;
drop trigger if exists phone_number_assigned on public.phone_numbers;
create trigger phone_number_assigned after insert or update of workspace_id on public.phone_numbers for each row execute function public.tg_phone_number_assigned();

create or replace function public.admin_set_call_provider(ws uuid, provider text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Only the SymphoKural team can do this'; end if;
  if provider not in ('sarvam', 'plivo') then raise exception 'Unknown calling service'; end if;
  update public.workspaces set call_provider = provider, updated_at = now() where id = ws;
end $$;

-- What the console shows for one company: calling service and chosen number.
create or replace function public.admin_company_calling(ws uuid)
returns table (call_provider text, caller_number_id uuid)
language sql stable security definer set search_path = '' as $$
  select w.call_provider, w.caller_number_id from public.workspaces w where w.id = ws and public.is_platform_admin()
$$;

-- 3. Sarvam Voice Agents connection --------------------------------------------------
-- One row. RLS is on with no policies, so only the server (service role) can read it;
-- the console writes it through admin_set_sarvam_config and never reads the key back.

create table if not exists public.platform_sarvam_config (
  id boolean primary key default true check (id),
  org_id text,
  sarvam_workspace_id text,
  app_id text,
  app_version integer,
  api_key text,
  updated_at timestamptz not null default now()
);
alter table public.platform_sarvam_config enable row level security;
revoke all on public.platform_sarvam_config from anon, authenticated;

create or replace function public.admin_sarvam_config()
returns table (org_id text, sarvam_workspace_id text, app_id text, app_version integer, has_api_key boolean, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.org_id, c.sarvam_workspace_id, c.app_id, c.app_version, c.api_key is not null, c.updated_at
  from public.platform_sarvam_config c where public.is_platform_admin()
$$;

create or replace function public.admin_set_sarvam_config(p_org_id text, p_workspace_id text, p_app_id text, p_app_version integer, p_api_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Only the SymphoKural team can do this'; end if;
  insert into public.platform_sarvam_config (id, org_id, sarvam_workspace_id, app_id, app_version, api_key, updated_at)
  values (true, nullif(trim(p_org_id), ''), nullif(trim(p_workspace_id), ''), nullif(trim(p_app_id), ''), p_app_version, nullif(trim(p_api_key), ''), now())
  on conflict (id) do update set
    org_id = excluded.org_id, sarvam_workspace_id = excluded.sarvam_workspace_id, app_id = excluded.app_id,
    app_version = excluded.app_version, api_key = coalesce(excluded.api_key, public.platform_sarvam_config.api_key), updated_at = now();
end $$;

revoke execute on function public.admin_set_call_provider(uuid, text), public.admin_company_calling(uuid), public.admin_sarvam_config(), public.admin_set_sarvam_config(text, text, text, integer, text) from public, anon;
grant execute on function public.admin_set_call_provider(uuid, text), public.admin_company_calling(uuid), public.admin_sarvam_config(), public.admin_set_sarvam_config(text, text, text, integer, text) to authenticated;

-- 4. More languages (Sarvam speaks 11 Indian languages plus English) ---------------

alter table public.campaigns drop constraint if exists campaigns_primary_language_check;
alter table public.campaigns add constraint campaigns_primary_language_check check (primary_language in
  ('English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Gujarati', 'Bengali', 'Punjabi', 'Odia', 'Assamese'));
alter table public.candidates drop constraint if exists candidates_preferred_language_check;
alter table public.candidates add constraint candidates_preferred_language_check check (preferred_language in
  ('English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Gujarati', 'Bengali', 'Punjabi', 'Odia', 'Assamese'));
