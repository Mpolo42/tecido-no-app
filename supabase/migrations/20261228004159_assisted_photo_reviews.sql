-- Reviewed contours belong to a single photo. The existing patient_id identifies
-- one lesion. A visit code groups different views of it on the same capture day.
create table private.photo_reviews (
  photo_id uuid primary key references public.patient_photos(id) on delete cascade,
  requested_at timestamptz,
  reviewed_at timestamptz,
  review jsonb,
  check (requested_at is not null or review is not null),
  check ((review is null) = (reviewed_at is null))
);
alter table private.photo_reviews enable row level security;
revoke all on private.photo_reviews from public, anon, authenticated, service_role;

-- Only the small allowlisted geometry can be stored, with no notes, image data,
-- patient names or client-supplied clinical conclusions. Recompute area from
-- the submitted scale and polygon before accepting a measurement.
create function private.valid_photo_review(r jsonb, area numeric)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  keys constant text[] := array['points','scale','width','height','reference','visit','assisted'];
  w numeric;
  h numeric;
  n integer;
  ref integer;
  v jsonb;
  x numeric;
  y numeric;
  vertices point[] := '{}';
  a point;
  b point;
  c point;
  d point;
  twice_area double precision := 0;
  px_per_cm double precision;
begin
  if r is null or jsonb_typeof(r) <> 'object' or octet_length(r::text) > 32768
    or not (r ?& keys) or (r - keys) <> '{}'
    or jsonb_typeof(r->'width') <> 'number' or jsonb_typeof(r->'height') <> 'number'
    or jsonb_typeof(r->'assisted') <> 'boolean'
    or jsonb_typeof(r->'visit') <> 'string' or r->>'visit' !~ '^(V[0-9]{4,8})?$'
    or jsonb_typeof(r->'points') <> 'array' or jsonb_typeof(r->'scale') <> 'array'
  then return false; end if;

  w := (r->>'width')::numeric;
  h := (r->>'height')::numeric;
  n := jsonb_array_length(r->'points');
  if w <> trunc(w) or h <> trunc(h) or not (w between 1 and 40000000)
    or not (h between 1 and 40000000) or w*h > 40000000 or n not between 3 and 256
  then return false; end if;
  if area is null then
    if r->'reference' <> 'null'::jsonb or r->'scale' <> '[]' then return false; end if;
  else
    if r->'reference' not in ('1'::jsonb, '2'::jsonb) or jsonb_array_length(r->'scale') <> 2
      or not (area > 0 and area <= 10000 and round(area,5) > 0)
    then return false; end if;
    ref := (r->>'reference')::numeric::integer;
  end if;

  for v in select value from jsonb_array_elements((r->'points') || (r->'scale')) loop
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
  if abs(twice_area) < 8 then return false; end if;
  if area is null then return true; end if;
  px_per_cm := (vertices[n+1] <-> vertices[n+2]) / ref;
  if px_per_cm < 10 then return false; end if;
  return abs((abs(twice_area) / 2 / (px_per_cm ^ 2))::numeric - area) <= 0.000005;
exception when data_exception then
  return false;
end;
$$;

-- Invalidate a stale contour if an existing client changes the date or area
-- directly. A still-open request survives only for the same lesion and file.
create function private.invalidate_photo_review()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.object_path is distinct from new.object_path or old.patient_id is distinct from new.patient_id then
    delete from private.photo_reviews where photo_id = old.id;
    return null;
  end if;
  delete from private.photo_reviews where photo_id = old.id and requested_at is null;
  update private.photo_reviews set review = null, reviewed_at = null
    where photo_id = old.id and review is not null;
  return null;
end;
$$;
revoke all on function private.valid_photo_review(jsonb,numeric), private.invalidate_photo_review()
  from public,anon,authenticated,service_role;
create trigger invalidate_review after update on public.patient_photos
  for each row when (old.captured_on is distinct from new.captured_on
    or old.area_cm2 is distinct from new.area_cm2 or old.object_path is distinct from new.object_path
    or old.patient_id is distinct from new.patient_id)
  execute function private.invalidate_photo_review();

-- Every privileged operation is confined to private. Invoker RPCs have no
-- direct grants to the review payloads. Pending and reviewed can coexist.
create function private.photo_review_status(p_patient_id bigint)
returns table(photo_id uuid, requested boolean, reviewed boolean, review jsonb)
language sql stable security definer set search_path = ''
as $$
  select p.id, r.requested_at is not null, r.review is not null,
    case when (select private.is_admin_aal2()) then r.review end
  from public.patient_photos p join private.photo_reviews r on r.photo_id = p.id
  where auth.uid() is not null and p.patient_id = p_patient_id and private.history_access(p_patient_id)
  order by p.id;
$$;
create function public.photo_review_status(p_patient_id bigint)
returns table(photo_id uuid, requested boolean, reviewed boolean, review jsonb)
language sql stable security invoker set search_path = ''
as $$ select * from private.photo_review_status(p_patient_id); $$;

create function private.pending_photo_reviews()
returns table(patient_id bigint) language sql stable security definer set search_path = ''
as $$
  select distinct p.patient_id from private.photo_reviews r
    join public.patient_photos p on p.id = r.photo_id
    where r.requested_at is not null and auth.uid() is not null and (select private.is_admin_aal2())
    order by p.patient_id;
$$;
create function public.pending_photo_reviews()
returns table(patient_id bigint) language sql stable security invoker set search_path = ''
as $$ select * from private.pending_photo_reviews(); $$;

create function private.request_photo_review(p_photo_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  lesion bigint;
begin
  if auth.uid() is null then return false; end if;
  select p.patient_id into lesion from public.patient_photos p
    where p.id = p_photo_id and private.history_access(p.patient_id);
  if not found then return false; end if;
  -- Serialize with invitation changes, revocation and professional review.
  perform 1 from public.pacientes where id = lesion for update;
  if not found or not private.history_access(lesion) then return false; end if;
  -- Direct membership removal and cascading account deletion do not lock the
  -- clinical record. Hold the caller's authorization through the write.
  if private.is_admin_aal2() then
    perform 1 from private.admin_users where user_id = auth.uid() for share;
  else
    perform 1 from private.portal_links where patient_id = lesion and user_id = auth.uid()
      and approved_at is not null for share;
  end if;
  if not found then return false; end if;
  perform 1 from public.patient_photos where id = p_photo_id and patient_id = lesion for update;
  if not found then return false; end if;
  insert into private.photo_reviews as r (photo_id,requested_at) values (p_photo_id,now())
    on conflict (photo_id) do update set requested_at = excluded.requested_at
      where r.requested_at is null;
  return true;
end;
$$;
create function public.request_photo_review(p_photo_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.request_photo_review(p_photo_id); $$;

create function private.save_photo_review(p_photo_id uuid,p_captured_on date,p_area_cm2 numeric,p_review jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  lesion bigint;
begin
  if auth.uid() is null or not private.is_admin_aal2()
    or p_captured_on is null or p_captured_on not between date '1900-01-01' and (now() at time zone 'UTC')::date
    or not private.valid_photo_review(p_review,p_area_cm2)
  then return false; end if;
  select p.patient_id into lesion from public.patient_photos p where p.id = p_photo_id;
  if not found then return false; end if;
  perform 1 from public.pacientes where id = lesion for update;
  if not found then return false; end if;
  -- Permission may have been withdrawn while waiting for another reviewer.
  perform 1 from private.admin_users where user_id = auth.uid() for share;
  if not found then return false; end if;
  -- Never reuse a visit code for another capture day of the same lesion.
  if p_review->>'visit' <> '' and exists (
    select from private.photo_reviews r join public.patient_photos p on p.id = r.photo_id
    where p.patient_id = lesion and p.id <> p_photo_id and p.captured_on <> p_captured_on
      and r.review->>'visit' = p_review->>'visit'
  ) then return false; end if;
  update public.patient_photos set captured_on = p_captured_on, area_cm2 = p_area_cm2
    where id = p_photo_id and patient_id = lesion and p_captured_on <= (created_at at time zone 'UTC')::date;
  if not found then return false; end if;
  insert into private.photo_reviews(photo_id,review,reviewed_at) values (p_photo_id,p_review,now())
    on conflict (photo_id) do update set requested_at = null, review = excluded.review, reviewed_at = excluded.reviewed_at;
  return true;
end;
$$;
create function public.save_photo_review(p_photo_id uuid,p_captured_on date,p_area_cm2 numeric,p_review jsonb)
returns boolean language sql security invoker set search_path = ''
as $$ select private.save_photo_review(p_photo_id,p_captured_on,p_area_cm2,p_review); $$;

revoke all on function private.photo_review_status(bigint),public.photo_review_status(bigint),
  private.pending_photo_reviews(),public.pending_photo_reviews(),
  private.request_photo_review(uuid),public.request_photo_review(uuid),
  private.save_photo_review(uuid,date,numeric,jsonb),public.save_photo_review(uuid,date,numeric,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.photo_review_status(bigint),public.photo_review_status(bigint),
  private.pending_photo_reviews(),public.pending_photo_reviews(),
  private.request_photo_review(uuid),public.request_photo_review(uuid),
  private.save_photo_review(uuid,date,numeric,jsonb),public.save_photo_review(uuid,date,numeric,jsonb)
  to authenticated;

-- The existing automatic reminder considers a reviewed contour without scale
-- complete. Explicit requests remain available regardless of date count.
create or replace function public.photo_review_queue(p_ids bigint[])
returns table(patient_id bigint) language sql stable security invoker set search_path = ''
as $$
  with dated as (
    select distinct on (p.patient_id,p.captured_on) p.id,p.patient_id,p.captured_on,p.area_cm2
      from public.patient_photos as p
      where (select private.is_admin_aal2()) and p.patient_id = any(p_ids[1:20])
        and p.captured_on is not null
      order by p.patient_id,p.captured_on desc,p.created_at desc,p.id
  ), latest as (
    select d.patient_id,(array_agg(d.id order by d.captured_on desc))[1] as photo_id
      from dated as d group by d.patient_id
      having count(*) >= 3 and (array_agg(d.area_cm2 order by d.captured_on desc))[1] is null
  )
  select l.patient_id from latest l where not exists (
    select from public.photo_review_status(l.patient_id) r where r.photo_id = l.photo_id and r.reviewed
  );
$$;
revoke all on function public.photo_review_queue(bigint[]) from public,anon,authenticated,service_role;
grant execute on function public.photo_review_queue(bigint[]) to authenticated;
