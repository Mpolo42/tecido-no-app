-- Research-only records. No authentication identifiers or patient data
-- from the care workflow are imported with the de-identified images.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('research-training','research-training',false,8388608,array['image/jpeg']);

-- Explicit enrollment by an operator. Being a reviewer never grants admin
-- rights or any access to the clinical records. No enrollment in this migration.
create table private.training_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- Stable pseudonyms. Revoking an enrollment must not erase the audit trail.
create table private.training_authors (
  user_id uuid primary key,
  author_code integer generated always as identity (maxvalue 99999) unique
);

create function private.training_polygon(p jsonb, w integer, h integer)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  n integer;
  v jsonb;
  x numeric;
  y numeric;
  vertices point[] := '{}';
  a point;
  b point;
  c point;
  d point;
  twice_area double precision := 0;
begin
  if p is null or jsonb_typeof(p) <> 'array' or octet_length(p::text) > 32768
    or w is null or h is null or w < 1 or h < 1 or w::bigint*h > 40000000
  then return false; end if;
  n := jsonb_array_length(p);
  if n not between 3 and 256 then return false; end if;

  for v in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(v) <> 'object' or not (v ?& array['x','y']) or (v - 'x' - 'y') <> '{}'
      or jsonb_typeof(v->'x') <> 'number' or jsonb_typeof(v->'y') <> 'number'
    then return false; end if;
    x := (v->>'x')::numeric;
    y := (v->>'y')::numeric;
    if x not between 0 and w or y not between 0 and h then return false; end if;
    vertices := array_append(vertices,point(x::double precision,y::double precision));
  end loop;

  for i in 1..n loop
    a := vertices[i];
    b := vertices[i % n + 1];
    c := vertices[(i + 1) % n + 1];
    if a ~= b or (a <-> b) + (a <-> c) <= (b <-> c)
      or (b <-> c) + (a <-> c) <= (a <-> b)
    then return false; end if;
    twice_area := twice_area + (a[0] - (vertices[1])[0]) * (b[1] - (vertices[1])[1])
                             - (a[1] - (vertices[1])[1]) * (b[0] - (vertices[1])[0]);
    for j in i+2..n loop
      if i = 1 and j = n then continue; end if;
      c := vertices[j];
      d := vertices[j % n + 1];
      if a ~= c or lseg(a,b) ?# lseg(c,d)
        or a <@ lseg(c,d) or b <@ lseg(c,d) or c <@ lseg(a,b) or d <@ lseg(a,b)
      then return false; end if;
    end loop;
  end loop;
  return abs(twice_area) >= 8;
exception when data_exception then
  return false;
end;
$$;

create table private.training_images (
  id text primary key check (id ~ '^I[0-9]{4,8}$'),
  path text not null unique check (path = id || '.jpg'),
  sha256 text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  width integer not null check (width > 0),
  height integer not null check (height > 0 and width::bigint*height <= 40000000),
  suggestion jsonb not null default '[]'
    check (suggestion = '[]' or private.training_polygon(suggestion,width,height)),
  captured_on date,
  status text not null default 'pending' check (status in ('pending','second','resolve','approved','excluded')),
  reason text check (reason in ('quality','unclear','duplicate','privacy','other')),
  revision integer not null default 0 check (revision >= 0),
  cycle integer not null default 1 check (cycle > 0),
  annotation jsonb,
  first_id uuid,
  second_id uuid,
  last_id uuid,
  check ((status = 'excluded') = (reason is not null)),
  check (second_id is null or (first_id is not null and second_id <> first_id)),
  check ((status in ('pending','excluded')) = (annotation is null)),
  check (status not in ('resolve','approved') or second_id is not null)
);
create unique index training_image_numbers on private.training_images ((substr(id,2)::integer));

create table private.training_history (
  image_id text not null references private.training_images(id),
  revision integer not null,
  cycle integer not null,
  actor uuid not null references private.training_authors(user_id),
  acted_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('review','resolve','approve','exclude','reopen')),
  annotation jsonb,
  reason text,
  primary key (image_id,revision)
);
create index training_history_actor on private.training_history(actor);
create unique index training_independent_reads on private.training_history(image_id,cycle,actor)
  where action = 'review';
alter table private.training_images enable row level security;
alter table private.training_reviewers enable row level security;
alter table private.training_authors enable row level security;
alter table private.training_history enable row level security;
revoke all on private.training_images, private.training_reviewers, private.training_authors, private.training_history
  from public,anon,authenticated,service_role;
revoke all on sequence private.training_authors_author_code_seq from public,anon,authenticated,service_role;

-- This single gate reveals only the caller's own enrollment before MFA.
create function private.training_access()
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (private.is_admin() or exists(
    select from private.training_reviewers where user_id = auth.uid()))
$$;
create function public.training_access()
returns boolean language sql stable security invoker set search_path = ''
as $$ select private.training_access() $$;

create function private.training_mfa()
returns boolean language sql stable security invoker set search_path = ''
as $$ select auth.uid() is not null and coalesce(auth.jwt()->>'aal','') = 'aal2' and private.training_access() $$;

-- Research-only reviewers may open the unassigned blind queue and their
-- own assignments. Other cases are absent from both Storage and the API.
create function private.training_visible(i private.training_images)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select private.is_admin_aal2() or
    (i.status in ('second','resolve','approved') and i.first_id is distinct from auth.uid() and
      coalesce(i.second_id=auth.uid(), i.status='second'))
$$;

create function private.training_object(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.training_mfa() and exists (
    select from private.training_images i where i.path=p_path and private.training_visible(i))
$$;
create policy research_training_read on storage.objects for select to authenticated
  using (bucket_id='research-training' and private.training_object(name));

create function private.training_author_code(n integer)
returns text language sql immutable security invoker set search_path = ''
as $$ select 'R' || case when n < 10 then '0' else '' end || n::text $$;

create function private.training_index()
returns table(id text, proposed boolean, status text, revision integer, mine boolean,
              reviewed boolean, changed boolean, reason text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  admin boolean := private.is_admin_aal2();
begin
  if caller is null or not private.training_mfa() then return; end if;
  return query
    select i.id, shown.allowed and i.suggestion <> '[]'::jsonb, i.status, i.revision,
      coalesce(i.last_id=caller,false), is_reader.participated,
      case when shown.allowed and i.annotation is not null and i.suggestion <> '[]'::jsonb
           then i.suggestion <> (i.annotation->'points') end,
      case when shown.allowed then i.reason end
    from private.training_images i
    cross join lateral (select coalesce(caller in (i.first_id,i.second_id),false) participated) is_reader
    cross join lateral (select admin or is_reader.participated allowed) shown
    where private.training_visible(i)
    order by i.id;
end;
$$;
create function public.training_index()
returns table(id text, proposed boolean, status text, revision integer, mine boolean,
              reviewed boolean, changed boolean, reason text)
language sql stable security invoker set search_path = ''
as $$ select * from private.training_index() $$;

-- A first assessment is assisted, a second one is blind. The same user
-- cannot switch roles and do both, even across a reopened review cycle.
create function private.training_can_review(i private.training_images)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select case when private.is_admin_aal2() then i.status = 'pending'
    else i.status='second' and i.second_id is null and i.first_id <> auth.uid()
      and not exists (
        select from private.training_history h where h.image_id=i.id and h.action='review'
          and h.actor=auth.uid() and not exists (
            select from private.training_history e where e.image_id=h.image_id and e.cycle=h.cycle
              and e.action='review' and e.revision<h.revision))
  end
$$;

create function private.training_photo(p_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  admin boolean := private.is_admin_aal2();
  i private.training_images;
  participant boolean;
  history jsonb := '[]';
  reconcile boolean;
begin
  if caller is null or not private.training_mfa() then return null; end if;
  select * into i from private.training_images where id=p_id;
  if not found or not private.training_visible(i) then return null; end if;
  participant := coalesce(caller in (i.first_id,i.second_id),false);
  reconcile := participant and i.second_id is not null and i.status in ('resolve','second');
  if admin or participant then
    select coalesce(jsonb_agg(jsonb_build_object(
      'revision', h.revision,'cycle',h.cycle,'reviewer',private.training_author_code(a.author_code),
      'at',h.acted_at,'action',h.action,'annotation',h.annotation,'reason',h.reason)
      order by h.revision),'[]') into history
    from private.training_history h join private.training_authors a on a.user_id=h.actor
      where h.image_id=p_id and (admin or h.cycle=i.cycle);
  end if;
  return jsonb_build_object(
    'id',i.id,'path',i.path,'sha256',i.sha256,'width',i.width,'height',i.height,
    'captured_on',i.captured_on,'revision',i.revision,'cycle',i.cycle,'status',i.status,
    'mine',coalesce(i.last_id=caller,false),'reviewed',participant,
    'canApprove',reconcile and i.status='second' and i.last_id <> caller,
    'canResolve',reconcile,'canReview',private.training_can_review(i),
    'canReopen',admin and i.status <> 'pending',
    'canExclude',i.status not in ('approved','excluded') and (admin or participant or private.training_can_review(i)),
    'annotation',case when admin or participant then i.annotation end,
    'suggestion',case when admin or participant then i.suggestion else '[]'::jsonb end,
    'reason',case when admin or participant then i.reason end,'history',history);
end;
$$;
create function public.training_photo(p_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.training_photo(p_id) $$;

-- Unknown metadata stays null until the records are checked. Grade is optional
-- even on the final contour. Only coded fields are accepted, no free text.
create function private.training_valid(a jsonb,w integer,h integer,complete boolean)
returns boolean language plpgsql stable security invoker set search_path = ''
as $$
declare
  keys constant text[] := array['points','patient','lesion','visit','date','split','grade'];
  k text;
begin
  if a is null or jsonb_typeof(a) <> 'object' or octet_length(a::text)>35000
    or not (a ?& keys) or a-keys <> '{}' or not private.training_polygon(a->'points',w,h)
  then return false; end if;
  foreach k in array array['patient','lesion','visit','date','split'] loop
    if a->>k is null then
      if complete then return false; end if;
    elsif jsonb_typeof(a->k) <> 'string' then return false;
    end if;
  end loop;
  if a->>'patient' !~ '^P[0-9]{4,8}$' or a->>'lesion' !~ '^L[0-9]{4,8}$'
    or a->>'visit' !~ '^V[0-9]{4,8}$' or a->>'split' not in ('treino','validacao','teste')
    or a->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (a->>'date')::date not between date '1900-01-01' and (now() at time zone 'UTC')::date
    or (a->'grade' <> 'null'::jsonb and
      (jsonb_typeof(a->'grade') <> 'number' or a->>'grade' !~ '^[0-5]$'))
  then return false; end if;
  return true;
exception when data_exception then return false;
end;
$$;

-- Cross-image constraints use numerical codes so that P0001 and P00001
-- cannot put the same person into two partitions. Never constrain a blind
-- reading on another reader's possibly erroneous candidate metadata.
create function private.training_consistent(p_id text,a jsonb)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select not exists (
    select from private.training_images i
    cross join lateral (select
       substr(i.annotation->>'patient',2)::int = substr(a->>'patient',2)::int same_person,
       substr(i.annotation->>'lesion',2)::int = substr(a->>'lesion',2)::int same_lesion,
       substr(i.annotation->>'visit',2)::int = substr(a->>'visit',2)::int same_visit) match
    where i.id <> p_id and i.status = 'approved' and
       ((same_person and i.annotation->>'split' <> a->>'split')
        or (same_lesion and not same_person)
        or (same_visit and (not same_lesion or i.annotation->>'date' <> a->>'date')))
  )
$$;

create function private.training_save(p_id text,p_revision integer,p_action text,p_annotation jsonb,p_reason text)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  admin boolean;
  participant boolean;
  i private.training_images;
begin
  if caller is null or not private.training_mfa() or p_revision is null or p_action is null
    or p_action not in ('review','resolve','approve','exclude','reopen')
    or (p_action <> 'exclude' and p_reason is not null)
    or (p_action not in ('review','resolve') and p_annotation is not null)
  then return false; end if;

  -- Serialize cross-image consistency checks with other saves and snapshots.
  perform pg_advisory_xact_lock(1787593302,3190531);
  select * into i from private.training_images where id=p_id for update;
  if not found or p_revision <> i.revision or not private.training_visible(i) then return false; end if;
  admin := private.is_admin_aal2();
  if admin then
    perform 1 from private.admin_users where user_id=caller for share;
  else
    perform 1 from private.training_reviewers where user_id=caller for share;
  end if;
  if not found then return false; end if;
  participant := coalesce(caller in (i.first_id,i.second_id),false);

  if p_action = 'review' then
    if not private.training_can_review(i) or not private.training_valid(p_annotation,i.width,i.height,false)
      then return false; end if;
    if i.status = 'pending' then
      i.first_id := caller;
      i.status := 'second';
    else
      i.second_id := caller;
      i.status := 'resolve';
    end if;
    i.annotation := p_annotation;
  elsif p_action = 'resolve' then
    if not participant or i.status not in ('resolve','second') or i.second_id is null
      or not private.training_valid(p_annotation,i.width,i.height,true)
      or not private.training_consistent(i.id,p_annotation)
    then return false; end if;
    i.status := 'second';
    i.annotation := p_annotation;
  elsif p_action = 'approve' then
    if not participant or i.status <> 'second' or i.second_id is null or i.last_id = caller
      or not private.training_valid(i.annotation,i.width,i.height,true)
      or not private.training_consistent(i.id,i.annotation)
    then return false; end if;
    i.status := 'approved';
  elsif p_action = 'exclude' then
    if i.status in ('approved','excluded') or p_reason is null
      or p_reason not in ('quality','unclear','duplicate','privacy','other')
      or not (admin or participant or private.training_can_review(i))
    then return false; end if;
    i.status := 'excluded';
    i.reason := p_reason;
    i.annotation := null;
  else
    if not admin or i.status = 'pending' then return false; end if;
    i.status := 'pending';
    i.cycle := i.cycle+1;
    i.reason := null;
    i.first_id := null;
    i.second_id := null;
    i.annotation := null;
  end if;

  if not exists (select from private.training_authors where user_id=caller) then
    insert into private.training_authors(user_id) values (caller);
  end if;
  update private.training_images set status=i.status,annotation=i.annotation,reason=i.reason,
    revision=i.revision+1,cycle=i.cycle,first_id=i.first_id,second_id=i.second_id,last_id=caller
    where id=i.id;
  insert into private.training_history(image_id,revision,cycle,actor,action,annotation,reason)
    values(i.id,i.revision+1,i.cycle,caller,p_action,i.annotation,i.reason);
  return true;
end;
$$;
create function public.training_save(p_id text,p_revision integer,p_action text,p_annotation jsonb,p_reason text)
returns boolean language sql volatile security invoker set search_path = ''
as $$ select private.training_save(p_id,p_revision,p_action,p_annotation,p_reason) $$;

-- The approved contour, two independent source readings and their original
-- suggestion stay tied to one image checksum and revision in the snapshot.
create function private.training_dataset()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_admin_aal2() then return '[]'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',i.id,'path',i.path,'sha256',i.sha256,'width',i.width,'height',i.height,
      'revision',i.revision,'annotation',i.annotation,'suggestion',i.suggestion,
      'reviewers',jsonb_build_array(private.training_author_code(a.author_code),
                                    private.training_author_code(b.author_code)),
      'first',f.annotation->'points','second',s.annotation->'points')
      order by i.id),'[]')
    from private.training_images i
    join private.training_history f on f.image_id=i.id and f.cycle=i.cycle and f.action='review' and f.actor=i.first_id
    join private.training_history s on s.image_id=i.id and s.cycle=i.cycle and s.action='review' and s.actor=i.second_id
    join private.training_authors a on a.user_id=i.first_id
    join private.training_authors b on b.user_id=i.second_id
    where i.status='approved'
  );
end;
$$;
create function public.training_dataset()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.training_dataset() $$;

-- No direct client access to validators, identity mapping or audit records.
revoke all on function private.training_polygon(jsonb,integer,integer),
  private.training_mfa(),private.training_author_code(integer),
  private.training_can_review(private.training_images),private.training_visible(private.training_images),
  private.training_valid(jsonb,integer,integer,boolean),private.training_consistent(text,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function private.training_access(),public.training_access(),private.training_object(text),
  private.training_index(),public.training_index(),private.training_photo(text),public.training_photo(text),
  private.training_save(text,integer,text,jsonb,text),public.training_save(text,integer,text,jsonb,text),
  private.training_dataset(),public.training_dataset()
  from public,anon,authenticated,service_role;
grant execute on function private.training_access(),public.training_access(),private.training_object(text),
  private.training_index(),public.training_index(),private.training_photo(text),public.training_photo(text),
  private.training_save(text,integer,text,jsonb,text),public.training_save(text,integer,text,jsonb,text),
  private.training_dataset(),public.training_dataset()
  to authenticated;
