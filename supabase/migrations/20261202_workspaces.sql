-- SymphoKural — Phase 1: company workspaces, team roles and invites.
-- Every row of customer data now belongs to one workspace (a customer company),
-- and people only see workspaces they are members of.
-- Safe to run once on an existing database: existing data moves into one workspace
-- owned by the first user.

begin;

-- 1. Workspaces, members and invites ---------------------------------------

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'recruiter' check (role in ('owner', 'admin', 'recruiter')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_id_idx on public.workspace_members(user_id);

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  role text not null default 'recruiter' check (role in ('admin', 'recruiter')),
  invited_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (workspace_id, email)
);

-- Deleting a campaign must not silently delete its contacts ("Delete campaign, keep
-- contacts" in the app). Kept contacts become individual contacts.
alter table public.candidates drop constraint if exists candidates_campaign_id_fkey;
alter table public.candidates add constraint candidates_campaign_id_fkey
  foreign key (campaign_id) references public.campaigns(id) on delete set null;

-- 2. Helper checks used by the security rules --------------------------------

create or replace function public.is_workspace_member(ws uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()))
$$;

create or replace function public.has_workspace_role(ws uuid, roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any(roles))
$$;

-- The workspace a signed-in person lands in when none is given (their oldest one).
create or replace function public.default_workspace_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.workspace_id from public.workspace_members m where m.user_id = (select auth.uid()) order by m.created_at, m.workspace_id limit 1
$$;

-- 3. Move existing data into a first workspace --------------------------------

do $$
declare first_user uuid; ws uuid;
begin
  select id into first_user from auth.users order by created_at limit 1;
  if first_user is not null and not exists (select 1 from public.workspaces) then
    insert into public.workspaces (name, created_by) values ('My company', first_user) returning id into ws;
    insert into public.workspace_members (workspace_id, user_id, role) values (ws, first_user, 'owner');
    -- Any other existing accounts join the same company as admins, so nobody loses access.
    insert into public.workspace_members (workspace_id, user_id, role)
      select ws, u.id, 'admin' from auth.users u where u.id <> first_user;
  end if;
end $$;

alter table public.campaigns           add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.candidates          add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.screening_questions add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.calls               add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.candidate_answers   add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.usage_events        add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.workspace_settings  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;

do $$
declare ws uuid;
begin
  select id into ws from public.workspaces order by created_at limit 1;
  if ws is not null then
    update public.campaigns           set workspace_id = ws where workspace_id is null;
    update public.candidates          set workspace_id = ws where workspace_id is null;
    update public.screening_questions set workspace_id = ws where workspace_id is null;
    update public.calls               set workspace_id = ws where workspace_id is null;
    update public.candidate_answers   set workspace_id = ws where workspace_id is null;
    update public.usage_events        set workspace_id = ws where workspace_id is null;
    update public.workspace_settings  set workspace_id = ws where workspace_id is null;
  end if;
end $$;

-- Provider settings now belong to the company, not to one person.
delete from public.workspace_settings s using public.workspace_settings newer
  where s.workspace_id = newer.workspace_id and s.updated_at < newer.updated_at;
alter table public.workspace_settings drop constraint if exists workspace_settings_user_id_key;
alter table public.workspace_settings alter column user_id drop not null;
alter table public.workspace_settings alter column user_id set default auth.uid();
alter table public.workspace_settings drop constraint if exists workspace_settings_workspace_id_key;
alter table public.workspace_settings add constraint workspace_settings_workspace_id_key unique (workspace_id);

alter table public.campaigns           alter column workspace_id set not null;
alter table public.candidates          alter column workspace_id set not null;
alter table public.screening_questions alter column workspace_id set not null;
alter table public.calls               alter column workspace_id set not null;
alter table public.candidate_answers   alter column workspace_id set not null;
alter table public.usage_events        alter column workspace_id set not null;
alter table public.workspace_settings  alter column workspace_id set not null;

create index if not exists campaigns_workspace_id_idx           on public.campaigns(workspace_id);
create index if not exists candidates_workspace_id_idx          on public.candidates(workspace_id);
create index if not exists screening_questions_workspace_id_idx on public.screening_questions(workspace_id);
create index if not exists calls_workspace_id_idx               on public.calls(workspace_id);
create index if not exists candidate_answers_workspace_id_idx   on public.candidate_answers(workspace_id);
create index if not exists usage_events_workspace_id_idx        on public.usage_events(workspace_id);

-- 4. Fill in and protect workspace_id automatically --------------------------
-- Child rows always take the workspace of their parent, so data can never be
-- linked across companies, and older code that doesn't send workspace_id keeps working.
-- These run with the caller's own permissions: a parent row someone can't see
-- counts as missing.

create or replace function public.tg_workspace_guard()
returns trigger language plpgsql set search_path = '' as $$
declare parent_ws uuid;
begin
  if tg_op = 'UPDATE' and new.workspace_id is distinct from old.workspace_id then
    raise exception 'Records cannot be moved to another workspace';
  end if;

  if tg_table_name = 'campaigns' then
    new.workspace_id := coalesce(new.workspace_id, public.default_workspace_id());

  elsif tg_table_name = 'candidates' then
    if new.campaign_id is not null then
      select c.workspace_id into parent_ws from public.campaigns c where c.id = new.campaign_id;
      if parent_ws is null then raise exception 'Campaign not found'; end if;
      if new.workspace_id is not null and new.workspace_id <> parent_ws then raise exception 'Campaign belongs to another workspace'; end if;
      new.workspace_id := parent_ws;
    else
      new.workspace_id := coalesce(new.workspace_id, public.default_workspace_id());
    end if;

  elsif tg_table_name = 'screening_questions' then
    select c.workspace_id into parent_ws from public.campaigns c where c.id = new.campaign_id;
    if parent_ws is null then raise exception 'Campaign not found'; end if;
    new.workspace_id := parent_ws;

  elsif tg_table_name = 'calls' then
    select c.workspace_id into parent_ws from public.candidates c where c.id = new.candidate_id;
    if parent_ws is null then raise exception 'Contact not found'; end if;
    new.workspace_id := parent_ws;

  elsif tg_table_name = 'candidate_answers' then
    select c.workspace_id into parent_ws from public.calls c where c.id = new.call_id;
    if parent_ws is null then raise exception 'Call not found'; end if;
    new.workspace_id := parent_ws;

  elsif tg_table_name = 'usage_events' then
    if new.call_id is not null then
      select c.workspace_id into parent_ws from public.calls c where c.id = new.call_id;
    elsif new.campaign_id is not null then
      select c.workspace_id into parent_ws from public.campaigns c where c.id = new.campaign_id;
    end if;
    new.workspace_id := coalesce(parent_ws, new.workspace_id);
  end if;

  if new.workspace_id is null then raise exception 'workspace_id is required'; end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['campaigns', 'candidates', 'screening_questions', 'calls', 'candidate_answers', 'usage_events'] loop
    execute format('drop trigger if exists workspace_guard on public.%I', t);
    -- candidates/usage re-check when the parent link changes; the others only on insert or workspace change.
    execute format('create trigger workspace_guard before insert or update on public.%I for each row execute function public.tg_workspace_guard()', t);
  end loop;
end $$;

-- 5. Security rules: people only reach their own company's data ---------------

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;

drop policy if exists "signed in team can manage campaigns" on public.campaigns;
drop policy if exists "signed in team can manage candidates" on public.candidates;
drop policy if exists "signed in team can manage questions" on public.screening_questions;
drop policy if exists "signed in team can manage calls" on public.calls;
drop policy if exists "signed in team can manage answers" on public.candidate_answers;
drop policy if exists "signed in team can manage usage" on public.usage_events;
drop policy if exists "signed in user can manage own workspace settings" on public.workspace_settings;

do $$
declare t text;
begin
  foreach t in array array['campaigns', 'candidates', 'screening_questions', 'calls', 'candidate_answers'] loop
    execute format('drop policy if exists "workspace members manage %1$s" on public.%1$I', t);
    execute format('create policy "workspace members manage %1$s" on public.%1$I for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id))', t);
  end loop;
end $$;

-- Usage is written by the calling system only; members can read it.
drop policy if exists "workspace members read usage" on public.usage_events;
create policy "workspace members read usage" on public.usage_events for select to authenticated using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace members read settings" on public.workspace_settings;
create policy "workspace members read settings" on public.workspace_settings for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists "workspace admins manage settings" on public.workspace_settings;
create policy "workspace admins manage settings" on public.workspace_settings for all to authenticated
  using (public.has_workspace_role(workspace_id, array['owner', 'admin']))
  with check (public.has_workspace_role(workspace_id, array['owner', 'admin']));

drop policy if exists "members see their workspaces" on public.workspaces;
create policy "members see their workspaces" on public.workspaces for select to authenticated using (public.is_workspace_member(id));
drop policy if exists "admins rename their workspace" on public.workspaces;
create policy "admins rename their workspace" on public.workspaces for update to authenticated
  using (public.has_workspace_role(id, array['owner', 'admin']))
  with check (public.has_workspace_role(id, array['owner', 'admin']));

drop policy if exists "members see their team" on public.workspace_members;
create policy "members see their team" on public.workspace_members for select to authenticated using (public.is_workspace_member(workspace_id));

drop policy if exists "admins see invites" on public.workspace_invites;
create policy "admins see invites" on public.workspace_invites for select to authenticated
  using (public.has_workspace_role(workspace_id, array['owner', 'admin']));
drop policy if exists "admins cancel invites" on public.workspace_invites;
create policy "admins cancel invites" on public.workspace_invites for delete to authenticated
  using (public.has_workspace_role(workspace_id, array['owner', 'admin']) and accepted_at is null);
-- New invites are created by the team-invite function, which also makes the sign-in link.

-- 6. Team actions -------------------------------------------------------------

create or replace function public.create_workspace(workspace_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  if (select auth.uid()) is null then raise exception 'Not signed in'; end if;
  insert into public.workspaces (name, created_by) values (btrim(workspace_name), (select auth.uid())) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, (select auth.uid()), 'owner');
  return ws;
end $$;

-- Team list with names and emails (which live in the protected auth schema).
create or replace function public.workspace_team(ws uuid)
returns table (user_id uuid, email text, full_name text, role text, joined_at timestamptz, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, coalesce(u.raw_user_meta_data->>'full_name', '')::text, m.role, m.created_at, u.last_sign_in_at
  from public.workspace_members m join auth.users u on u.id = m.user_id
  where m.workspace_id = ws and public.is_workspace_member(ws)
  order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at
$$;

create or replace function public.set_member_role(ws uuid, member uuid, new_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare caller_role text; member_role text;
begin
  if new_role not in ('owner', 'admin', 'recruiter') then raise exception 'Unknown role'; end if;
  select role into caller_role from public.workspace_members where workspace_id = ws and user_id = (select auth.uid());
  select role into member_role from public.workspace_members where workspace_id = ws and user_id = member;
  if member_role is null then raise exception 'This person is not in the workspace'; end if;
  if caller_role is null or caller_role = 'recruiter' then raise exception 'Only owners and admins can change roles'; end if;
  if caller_role <> 'owner' and (new_role = 'owner' or member_role = 'owner') then raise exception 'Only an owner can change owner access'; end if;
  if member_role = 'owner' and new_role <> 'owner'
     and (select count(*) from public.workspace_members where workspace_id = ws and role = 'owner') = 1 then
    raise exception 'A workspace needs at least one owner';
  end if;
  update public.workspace_members set role = new_role where workspace_id = ws and user_id = member;
end $$;

create or replace function public.remove_member(ws uuid, member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare caller_role text; member_role text;
begin
  select role into caller_role from public.workspace_members where workspace_id = ws and user_id = (select auth.uid());
  select role into member_role from public.workspace_members where workspace_id = ws and user_id = member;
  if member_role is null then raise exception 'This person is not in the workspace'; end if;
  if caller_role is null then raise exception 'Not allowed'; end if;
  if member <> (select auth.uid()) then
    if caller_role = 'recruiter' then raise exception 'Only owners and admins can remove people'; end if;
    if member_role = 'owner' and caller_role <> 'owner' then raise exception 'Only an owner can remove an owner'; end if;
  end if;
  if member_role = 'owner' and (select count(*) from public.workspace_members where workspace_id = ws and role = 'owner') = 1 then
    raise exception 'A workspace needs at least one owner';
  end if;
  delete from public.workspace_members where workspace_id = ws and user_id = member;
  -- Let them be invited again later.
  delete from public.workspace_invites i using auth.users u
    where i.workspace_id = ws and u.id = member and i.email = lower(u.email);
end $$;

-- Joins every workspace the signed-in person was invited to. Called after sign-in.
create or replace function public.accept_workspace_invites()
returns integer language plpgsql security definer set search_path = '' as $$
declare my_email text := lower(coalesce((select auth.jwt()) ->> 'email', '')); joined integer;
begin
  if (select auth.uid()) is null or my_email = '' then return 0; end if;
  insert into public.workspace_members (workspace_id, user_id, role)
    select i.workspace_id, (select auth.uid()), i.role from public.workspace_invites i
    where i.email = my_email and i.accepted_at is null
    on conflict (workspace_id, user_id) do nothing;
  get diagnostics joined = row_count;
  update public.workspace_invites set accepted_at = now() where email = my_email and accepted_at is null;
  return joined;
end $$;

-- Used only by the team-invite server function: may it hand out a first-time sign-in link
-- for this email? Only for brand-new people who never signed in and belong to no other company.
create or replace function public.invite_target_status(target_email text, ws uuid)
returns table (user_exists boolean, ever_signed_in boolean, other_workspaces integer)
language sql stable security definer set search_path = '' as $$
  select u.id is not null,
         coalesce(u.last_sign_in_at is not null, false),
         (select count(*)::int from public.workspace_members m where m.user_id = u.id and m.workspace_id <> ws)
       + (select count(*)::int from public.workspace_invites i where i.email = lower(btrim(target_email)) and i.workspace_id <> ws and i.accepted_at is null)
  from (select 1) one left join auth.users u on lower(u.email) = lower(btrim(target_email))
$$;
revoke all on function public.invite_target_status(text, uuid) from public, anon, authenticated;
grant execute on function public.invite_target_status(text, uuid) to service_role;

revoke all on function public.create_workspace(text), public.workspace_team(uuid), public.set_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid), public.accept_workspace_invites(), public.default_workspace_id(),
  public.is_workspace_member(uuid), public.has_workspace_role(uuid, text[]) from public, anon;
grant execute on function public.create_workspace(text), public.workspace_team(uuid), public.set_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid), public.accept_workspace_invites(), public.default_workspace_id(),
  public.is_workspace_member(uuid), public.has_workspace_role(uuid, text[]) to authenticated;

grant select, update on public.workspaces to authenticated;
grant select on public.workspace_members to authenticated;
grant select, delete on public.workspace_invites to authenticated;
grant all on public.workspaces, public.workspace_members, public.workspace_invites to service_role;

commit;
