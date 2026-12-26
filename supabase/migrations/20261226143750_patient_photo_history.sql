-- One clinical record represents a single lesion. A portal login never grants staff privileges.
create table private.portal_links (
  patient_id bigint primary key references public.pacientes(id) on delete cascade,
  revision uuid not null unique default gen_random_uuid(),
  invitation uuid unique default gen_random_uuid(),
  expires_at timestamptz not null default now() + interval '24 hours',
  user_id uuid unique references auth.users(id) on delete cascade,
  login_code text unique check (login_code ~ '^[A-F0-9]{16}$'),
  approved_at timestamptz,
  check ((user_id is null) = (login_code is null)),
  check (user_id is null or invitation is null),
  check (approved_at is null or user_id is not null)
);
alter table private.portal_links enable row level security;
revoke all on private.portal_links from public, anon, authenticated, service_role;
grant select, update on private.portal_links to service_role;

create table private.portal_events (
  id bigint generated always as identity primary key,
  patient_id bigint not null,
  actor uuid,
  event text not null check (event in ('issue','approve','revoke','upload','measure')),
  occurred_at timestamptz not null default now()
);
alter table private.portal_events enable row level security;
revoke all on private.portal_events from public, anon, authenticated, service_role;
grant insert on private.portal_events to service_role;
grant usage on sequence private.portal_events_id_seq to service_role;

-- Compare revision on every decision. A stale approval must not apply to a new applicant.
create function private.manage_portal(p_patient_id bigint, p_action text, p_revision uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  item private.portal_links%rowtype;
  result jsonb;
begin
  if not private.is_admin_aal2() then raise insufficient_privilege; end if;
  perform 1 from public.pacientes where id = p_patient_id for update;
  if not found then raise no_data_found; end if;
  select * into item from private.portal_links where patient_id = p_patient_id for update;
  if p_action <> 'status' and item.revision is distinct from p_revision then
    raise exception 'Refresh required';
  end if;
  case p_action
    when 'issue' then
      if item.user_id is not null then raise exception 'Revoke first'; end if;
      delete from private.portal_links where patient_id = p_patient_id;
      insert into private.portal_links(patient_id) values (p_patient_id) returning * into item;
    when 'approve' then
      if item.user_id is null or item.approved_at is not null or item.expires_at <= now()
        or exists (select 1 from private.admin_users where user_id = item.user_id) then
        raise exception 'Invalid approval';
      end if;
      update private.portal_links set approved_at = now(), revision = gen_random_uuid()
        where patient_id = p_patient_id returning * into item;
    when 'revoke' then
      delete from private.portal_links where patient_id = p_patient_id;
      item := null;
    when 'status' then null;
    else raise exception 'Invalid action';
  end case;
  if p_action <> 'status' then
    insert into private.portal_events(patient_id,actor,event) values(p_patient_id,auth.uid(),p_action);
  end if;
  result := jsonb_build_object('revision',item.revision,'login',item.login_code,'expires',item.expires_at,
    'status',case when item.patient_id is null then 'none'
      when item.approved_at is not null then 'approved'
      when item.expires_at <= now() then 'expired'
      when item.user_id is not null then 'pending'
      when item.invitation is null then 'processing' else 'invited' end);
  if p_action = 'issue' then result := result || jsonb_build_object('invitation', item.invitation); end if;
  return result;
end;
$$;
create function public.manage_portal(p_patient_id bigint, p_action text, p_revision uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.manage_portal(p_patient_id,p_action,p_revision); $$;

-- The Edge Function must consume an unexpired invitation before creating a login.
-- Never collect or silently mark anyone's actual email as verified.
create function public.consume_portal_invite(p_invite uuid)
returns uuid language sql security invoker set search_path = ''
as $$
  update private.portal_links set invitation = null, revision = gen_random_uuid()
    where invitation = p_invite and expires_at > now() and user_id is null returning revision;
$$;
create function public.finish_portal_signup(p_revision uuid, p_user uuid, p_login text)
returns boolean language sql security invoker set search_path = ''
as $$
  with registered as (
    update private.portal_links set user_id = p_user, login_code = p_login,
      revision = gen_random_uuid(), expires_at = now() + interval '7 days'
      where revision = p_revision and invitation is null and user_id is null and expires_at > now()
      returning 1
  ) select exists(select 1 from registered);
$$;
revoke all on function public.consume_portal_invite(uuid),public.finish_portal_signup(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.consume_portal_invite(uuid),public.finish_portal_signup(uuid,uuid,text) to service_role;

create function private.my_portal()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('approved',approved_at is not null, 'login',login_code,
    'patient_id',case when approved_at is not null and auth.jwt()->>'aal' = 'aal2' then patient_id::text end)
  from private.portal_links where user_id = auth.uid() and (approved_at is not null or expires_at > now());
$$;
create function public.my_portal()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.my_portal(); $$;

create function private.history_access(p_patient_id bigint)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_admin_aal2() or (coalesce(auth.jwt()->>'aal','') = 'aal2' and exists(
    select 1 from private.portal_links where patient_id = p_patient_id
      and user_id = auth.uid() and approved_at is not null
  ));
$$;
revoke all on function private.manage_portal(bigint,text,uuid),public.manage_portal(bigint,text,uuid),
  private.my_portal(),public.my_portal(),private.history_access(bigint) from public,anon,authenticated,service_role;
grant execute on function private.manage_portal(bigint,text,uuid),public.manage_portal(bigint,text,uuid),
  private.my_portal(),public.my_portal(),private.history_access(bigint) to authenticated;

create table public.patient_photos (
  id uuid primary key default gen_random_uuid(),
  patient_id bigint not null references public.pacientes(id) on delete cascade,
  object_path text not null,
  original boolean not null default false,
  captured_on date,
  area_cm2 numeric(12,5) check (area_cm2 is null or (area_cm2 > 0 and area_cm2 <= 10000 and captured_on is not null)),
  fingerprint text check (fingerprint ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  check (original or (object_path ~ '^followup/[a-f0-9-]{36}\.jpg$' and captured_on is not null and fingerprint is not null)),
  check (captured_on is null or captured_on between date '1900-01-01' and (now() at time zone 'UTC')::date),
  unique(patient_id, fingerprint)
);
create index patient_photos_path_idx on public.patient_photos(object_path);
create index patient_photos_patient_time_idx on public.patient_photos(patient_id,created_at desc);
create unique index single_intake_photo on public.patient_photos(patient_id) where original;
alter table public.patient_photos enable row level security;
revoke all on public.patient_photos from public,anon,authenticated,service_role;
grant select(id,patient_id,object_path,original,captured_on,area_cm2,created_at),update(captured_on,area_cm2)
  on public.patient_photos to authenticated;
grant select, insert on public.patient_photos to service_role;
create policy history_read on public.patient_photos for select to authenticated
  using (private.history_access(patient_id));
create policy history_measure on public.patient_photos for update to authenticated
  using ((select private.is_admin_aal2())) with check ((select private.is_admin_aal2()));
-- Follow-ups have no client Storage policy. The authenticated function checks
-- row visibility before reading bytes. Existing original-photo staff grants remain.
-- Preserve intake images in place. The registration date is not a capture date.
insert into public.patient_photos(patient_id,object_path,original,created_at)
  select id,foto_path,true,coalesce(created_at,now()) from public.pacientes where foto_path is not null;
create function private.portal_photo_event()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.patient_photos(patient_id,object_path,original) values(new.id,new.foto_path,true);
  elsif tg_op = 'UPDATE' then
    insert into private.portal_events(patient_id,actor,event) values(new.patient_id,auth.uid(),'measure');
  elsif not old.original then
    insert into private.storage_cleanup_queue (object_path,patient_id,reason,ready_at)
      values (old.object_path,old.patient_id,'patient_deleted',now())
      on conflict (object_path) do update set reason = excluded.reason,ready_at = excluded.ready_at;
  end if;
  return null;
end;
$$;
revoke all on function private.portal_photo_event() from public,anon,authenticated,service_role;
create trigger mirror_first_photo after insert on public.pacientes
  for each row when (new.foto_path is not null) execute function private.portal_photo_event();
create trigger audit_measure_or_queue after update or delete on public.patient_photos
  for each row execute function private.portal_photo_event();

-- Attach only server-generated objects. Check access again after the HTTP upload,
-- serialize with revocation and enforce a limit even under concurrent requests.
create function private.validate_portal_upload(p_patient_id bigint,p_user uuid,p_path text,p_hash text,p_commit boolean)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.pacientes where id=p_patient_id for update;
  if not found or not (exists(select 1 from private.admin_users where user_id=p_user)
    or exists(select 1 from private.portal_links where patient_id=p_patient_id and user_id=p_user and approved_at is not null))
  then return 'denied'; end if;
  if p_path is null or p_path !~ '^followup/[a-f0-9-]{36}\.jpg$' or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return 'denied';
  end if;
  if exists(select 1 from public.patient_photos where patient_id=p_patient_id and fingerprint=p_hash) then
    return 'duplicate';
  end if;
  if (select count(*) from public.patient_photos where patient_id=p_patient_id and not original
    and created_at > now() - interval '24 hours') >= 10 then return 'limit'; end if;
  if p_commit then
    delete from private.storage_cleanup_queue where object_path=p_path and patient_id=p_patient_id
      and reason='pending_history' and attempts=0 and ready_at > now();
    if not found then return 'denied'; end if;
  else
    if (select count(*) from private.storage_cleanup_queue where patient_id=p_patient_id
        and reason='pending_history' and ready_at > now()) >= 5 then return 'limit'; end if;
    insert into private.storage_cleanup_queue(object_path,patient_id,reason,ready_at)
      values(p_path,p_patient_id,'pending_history',now()+interval '1 hour');
  end if;
  return 'allowed';
end;
$$;
create function public.portal_upload(p_patient_id bigint,p_user uuid,p_path text,p_hash text,p_date date,p_commit boolean)
returns text language plpgsql security invoker set search_path = ''
as $$
declare status text;
begin
  if p_date is null or p_date not between date '1900-01-01' and (now() at time zone 'UTC')::date
    or p_commit is null then return 'denied'; end if;
  status := private.validate_portal_upload(p_patient_id,p_user,p_path,p_hash,p_commit);
  if status = 'allowed' and p_commit then
    insert into public.patient_photos(patient_id,object_path,fingerprint,captured_on)
      values(p_patient_id,p_path,p_hash,p_date);
    insert into private.portal_events(patient_id,actor,event) values(p_patient_id,p_user,'upload');
  end if;
  return status;
end;
$$;
revoke all on function private.validate_portal_upload(bigint,uuid,text,text,boolean),
  public.portal_upload(bigint,uuid,text,text,date,boolean) from public,anon,authenticated,service_role;
grant execute on function private.validate_portal_upload(bigint,uuid,text,text,boolean),
  public.portal_upload(bigint,uuid,text,text,date,boolean) to service_role;

create or replace function public.get_photo_cleanup(p_patient_id bigint default null, p_limit integer default 20)
returns table (id bigint, object_path text) language plpgsql security invoker set search_path = ''
as $$
begin
  -- Once an upload is attached, its pre-upload safety entry is no longer needed.
  -- A future patient deletion creates a new entry in the trigger above.
  delete from private.storage_cleanup_queue as queued
    where exists (select 1 from public.pacientes as patient where patient.foto_path = queued.object_path)
       or exists (select 1 from public.patient_photos as photo where photo.object_path = queued.object_path);
  return query
    with candidates as (
      select queued.id from private.storage_cleanup_queue as queued
      where queued.ready_at <= now()
        and (p_patient_id is null or queued.patient_id = p_patient_id)
        and not exists (select 1 from public.pacientes as patient where patient.foto_path = queued.object_path)
        and not exists (select 1 from public.patient_photos as photo where photo.object_path = queued.object_path)
      order by queued.ready_at, queued.id
      limit greatest(1, least(coalesce(p_limit, 20), 100))
      for update skip locked
    ), claimed as (
      update private.storage_cleanup_queue as queued
      set ready_at = now() + interval '5 minutes', attempts = queued.attempts + 1
      from candidates where queued.id = candidates.id
      returning queued.id, queued.object_path
    )
    select claimed.id, claimed.object_path from claimed;
end;
$$;
revoke all on function public.get_photo_cleanup(bigint, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_photo_cleanup(bigint, integer) to service_role;
