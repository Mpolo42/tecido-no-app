-- Owner assignment is a separate, verified operation. No production identity in source.
alter table private.admin_users
  add column superadmin boolean not null default false,
  add column suspended boolean not null default false,
  add column revision uuid not null default gen_random_uuid(),
  add constraint owner_always_active check (not (superadmin and suspended));
create unique index single_admin_owner on private.admin_users(superadmin) where superadmin;

-- Keep the actor and address at the time of each decision, including after revocation.
create table private.admin_events (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  actor_email text not null,
  target_id uuid,
  target_email text not null,
  action text not null check (action in ('bootstrap','add','suspend','reactivate','remove',
    'invite_requested','invite_sent','invite_failed')),
  occurred_at timestamptz not null default clock_timestamp()
);
create table private.admin_invitations (
  finished_at timestamptz,
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  actor_email text not null,
  target_email text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index admin_invitations_created on private.admin_invitations(created_at);
create index admin_invitations_target on private.admin_invitations(target_email,created_at);
alter table private.admin_events enable row level security;
alter table private.admin_invitations enable row level security;
revoke all on private.admin_events,private.admin_invitations from public,anon,authenticated,service_role;
revoke all on sequence private.admin_events_id_seq from public,anon,authenticated,service_role;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select from private.admin_users where user_id = auth.uid() and not suspended)
$$;

-- Recheck membership after obtaining row locks on in-flight writes. Update only
-- the four known predicates so image validation and model checks stay intact.
do $migration$
declare
  patch record;
  body text;
begin
  for patch in select * from (values
    ('private.training_save(text,integer,text,jsonb,text)'::regprocedure,
     'from private.admin_users where user_id=caller for share',
     'from private.admin_users where user_id=caller and not suspended for share'),
    ('private.training_register(jsonb,jsonb,jsonb)'::regprocedure,
     'from private.admin_users where user_id=auth.uid() for share',
     'from private.admin_users where user_id=auth.uid() and not suspended for share'),
    ('private.training_activate(integer)'::regprocedure,
     'from private.admin_users where user_id=auth.uid() for share',
     'from private.admin_users where user_id=auth.uid() and not suspended for share'),
    ('private.validate_portal_upload(bigint,uuid,text,text,boolean)'::regprocedure,
     'from private.admin_users where user_id=p_user)',
     'from private.admin_users where user_id=p_user and not suspended for share)')
  ) as predicates(fn,previous,replacement)
  loop
    body := pg_get_functiondef(patch.fn);
    if strpos(body,patch.previous) = 0 then raise exception 'Review changed predicate in %', patch.fn; end if;
    execute replace(body,patch.previous,patch.replacement);
  end loop;
end $migration$;

-- Membership is tied to Auth UUIDs, never to editable JWT profile attributes.
-- A stale JWT from a closed or downgraded session cannot authorize management.
create function private.superadmin_access()
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_admin_aal2() and exists (
    select from private.admin_users a
    join auth.users u on u.id=a.user_id
    join auth.sessions s on s.user_id=u.id
    where a.user_id=auth.uid() and a.superadmin and not a.suspended
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and s.id::text=auth.jwt()->>'session_id' and s.aal='aal2'
      and (s.not_after is null or s.not_after>now())
  )
$$;
create function public.superadmin_access()
returns boolean language sql stable security invoker set search_path = ''
as $$ select private.superadmin_access() $$;

create function private.admin_directory(p_before bigint)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  members jsonb;
  page jsonb;
  cursor_id bigint;
begin
  if not private.superadmin_access() then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id',a.user_id,'email',u.email,'superadmin',a.superadmin,'suspended',a.suspended,
    'created_at',a.created_at,'last_sign_in_at',u.last_sign_in_at,'revision',a.revision,
    'mfa',exists(select from auth.mfa_factors m where m.user_id=a.user_id and m.status='verified' and m.factor_type='totp')
  ) order by a.superadmin desc,lower(u.email),a.user_id),'[]') into members
  from private.admin_users a join auth.users u on u.id=a.user_id;

  select coalesce(jsonb_agg(to_jsonb(e) order by e.id desc),'[]'),min(e.id) into page,cursor_id
  from (select id,actor_email,target_email,action,occurred_at from private.admin_events
    where p_before is null or id < p_before order by id desc limit 20) e;
  if not exists(select from private.admin_events where id < cursor_id) then cursor_id:=null; end if;
  return jsonb_build_object('members',members,'events',page,'next_before',cursor_id);
end $$;
create function public.admin_directory(p_before bigint default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.admin_directory(p_before) $$;

-- Inputs are normalized before use. Reject internal patient aliases even if unlinked.
create function private.admin_address(p_email text)
returns text language sql immutable strict security invoker set search_path = ''
as $$
  select case when length(address) between 5 and 254 and address not like '%.invalid'
    and strpos(address,'..')=0 and address not like '.%' and strpos(address,'.@')=0
    and address collate "C" ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    then address end
  from (select lower(btrim(p_email)) as address) normalized
$$;
revoke all on function private.admin_address(text) from public,anon,authenticated,service_role;

-- A grant is explicit. An invitation, a login and a profile edit never grant a role.
create function private.admin_manage(p_action text,p_email text,p_revision uuid)
returns text language plpgsql volatile security definer set search_path = ''
as $$
declare
  address text;
  account record;
  member private.admin_users%rowtype;
  owner_email text;
  result text;
begin
  if not private.superadmin_access() then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('add','suspend','reactivate','remove') then return 'ineligible'; end if;
  address := case when p_action='add' then private.admin_address(p_email) else lower(btrim(p_email)) end;
  if address is null or address='' then return 'ineligible'; end if;

  -- A second tab cannot change a grant using an obsolete snapshot. Lock the
  -- identity while checking its current email and patient/research enrollment.
  begin
    select u.id,u.email,u.email_confirmed_at,u.invited_at,u.deleted_at,u.banned_until,
           u.is_anonymous,u.is_sso_user,u.aud,u.role
    into strict account from auth.users u
    where lower(u.email)=address
      and (p_action='add' or exists(select from private.admin_users a where a.user_id=u.id and a.revision=p_revision))
    for update;
  exception
    when no_data_found then return case when p_action='add' then 'not_found' else 'stale' end;
    when too_many_rows then return 'ineligible';
  end;
  select * into member from private.admin_users where user_id=account.id for update;
  if member.superadmin or account.id=auth.uid() then return 'protected'; end if;
  if p_action='add' then
    if member.user_id is not null then return 'already_admin'; end if;
    if p_revision is not null then return 'stale'; end if;
  elsif member.user_id is null or p_revision is distinct from member.revision then
    return 'stale';
  end if;

  if p_action in ('add','reactivate') then
    if private.admin_address(address) is null or account.deleted_at is not null
      or account.banned_until>now() or account.is_anonymous or account.is_sso_user
      or account.aud is distinct from 'authenticated' or account.role is distinct from 'authenticated'
      or exists(select from private.portal_links where user_id=account.id)
      or exists(select from private.training_reviewers where user_id=account.id)
    then return 'ineligible'; end if;
    if account.email_confirmed_at is null then
      return case when account.invited_at is not null and p_action='add' then 'invite_pending' else 'ineligible' end;
    end if;
  end if;

  select u.email into strict owner_email from auth.users u where u.id=auth.uid();
  case p_action
    when 'add' then
      insert into private.admin_users(user_id) values (account.id);
      result:='added';
    when 'remove' then
      delete from private.admin_users where user_id=account.id and not superadmin;
      result:='removed';
    else
      if member.suspended=(p_action='suspend') then return 'stale'; end if;
      update private.admin_users set suspended=(p_action='suspend'),revision=gen_random_uuid()
        where user_id=account.id and not superadmin;
      result:=case when p_action='suspend' then 'suspended' else 'reactivated' end;
  end case;
  insert into private.admin_events(actor_id,actor_email,target_id,target_email,action)
    values (auth.uid(),owner_email,account.id,account.email,p_action);
  return result;
end $$;
create function public.admin_manage(p_action text,p_email text,p_revision uuid default null)
returns text language sql volatile security invoker set search_path = ''
as $$ select private.admin_manage(p_action,p_email,p_revision) $$;

-- Only the authenticated owner can reserve an email. Only the Edge Function
-- can acknowledge the result. Neither step inserts an admin membership.
create function private.admin_invite_start(p_email text)
returns uuid language plpgsql volatile security definer set search_path = ''
as $$
declare
  address text;
  attempt uuid;
  owner_email text;
begin
  if not private.superadmin_access() then raise insufficient_privilege; end if;
  address:=private.admin_address(p_email);
  if address is null then return null; end if;
  perform pg_advisory_xact_lock(1787593302,3190532);
  if exists(select from auth.users u where lower(u.email)=address and
        (u.email_confirmed_at is not null or u.invited_at is null or u.deleted_at is not null
         or u.banned_until>now() or u.is_anonymous or u.is_sso_user
         or exists(select from private.admin_users where user_id=u.id)
         or exists(select from private.portal_links where user_id=u.id)
         or exists(select from private.training_reviewers where user_id=u.id)))
    or exists(select from private.admin_invitations where target_email=address and created_at>now()-interval '5 minutes')
    or (select count(*) from private.admin_invitations where created_at>now()-interval '1 hour')>=10
  then return null; end if;
  select u.email into strict owner_email from auth.users u where u.id=auth.uid();
  delete from private.admin_invitations where created_at<now()-interval '1 day';
  insert into private.admin_invitations(actor_id,actor_email,target_email)
    values(auth.uid(),owner_email,address) returning id into attempt;
  insert into private.admin_events(actor_id,actor_email,target_email,action)
    values(auth.uid(),owner_email,address,'invite_requested');
  return attempt;
end $$;
create function public.admin_invite_start(p_email text)
returns uuid language sql volatile security invoker set search_path = ''
as $$ select private.admin_invite_start(p_email) $$;

create function private.admin_invite_finish(p_attempt uuid,p_success boolean)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare invitation private.admin_invitations%rowtype;
begin
  if p_success is null then return false; end if;
  update private.admin_invitations set finished_at=clock_timestamp()
    where id=p_attempt and finished_at is null returning * into invitation;
  if not found then return false; end if;
  insert into private.admin_events(actor_id,actor_email,target_email,action)
    values(invitation.actor_id,invitation.actor_email,invitation.target_email,
           case when p_success then 'invite_sent' else 'invite_failed' end);
  return true;
end $$;
create function public.admin_invite_finish(p_attempt uuid,p_success boolean)
returns boolean language sql volatile security invoker set search_path = ''
as $$ select private.admin_invite_finish(p_attempt,p_success) $$;

revoke all on function private.superadmin_access(),public.superadmin_access(),
  private.admin_directory(bigint),public.admin_directory(bigint),
  private.admin_manage(text,text,uuid),public.admin_manage(text,text,uuid),
  private.admin_invite_start(text),public.admin_invite_start(text),
  private.admin_invite_finish(uuid,boolean),public.admin_invite_finish(uuid,boolean)
from public,anon,authenticated,service_role;

grant execute on function private.superadmin_access(),public.superadmin_access(),
  private.admin_directory(bigint),public.admin_directory(bigint),
  private.admin_manage(text,text,uuid),public.admin_manage(text,text,uuid),
  private.admin_invite_start(text),public.admin_invite_start(text)
to authenticated;
grant execute on function private.admin_invite_finish(uuid,boolean),public.admin_invite_finish(uuid,boolean)
to service_role;
