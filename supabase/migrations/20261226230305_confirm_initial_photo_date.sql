-- An undated intake image may be dated once by its owner or by staff.
-- Existing grants on history, measurements and Storage remain unchanged.
create function private.confirm_initial_photo_date(p_photo_id uuid, p_date date)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'aal','') <> 'aal2'
    or p_date is null or p_date not between date '1900-01-01' and (now() at time zone 'UTC')::date
    then return false; end if;
  update public.patient_photos as photo set captured_on = p_date
    where photo.id = p_photo_id and photo.original and photo.captured_on is null
    and photo.area_cm2 is null and private.history_access(photo.patient_id)
    and p_date <= (photo.created_at at time zone 'UTC')::date;
  return found;
end;
$$;
create function public.confirm_initial_photo_date(p_photo_id uuid, p_date date)
returns boolean language sql security invoker set search_path = ''
as $$ select private.confirm_initial_photo_date(p_photo_id,p_date); $$;
revoke all on function private.confirm_initial_photo_date(uuid,date),public.confirm_initial_photo_date(uuid,date)
  from public,anon,authenticated,service_role;
grant execute on function private.confirm_initial_photo_date(uuid,date),public.confirm_initial_photo_date(uuid,date)
  to authenticated;

-- A reminder for the staff list, without uploading or trusting client-generated
-- conclusions. A new unmeasured photo on the most recent day prompts review.
create function public.photo_review_queue(p_ids bigint[])
returns table(patient_id bigint) language sql stable security invoker set search_path = ''
as $$
  with dated as (
    select distinct on (p.patient_id,p.captured_on) p.patient_id,p.captured_on,p.area_cm2
      from public.patient_photos as p
      where (select private.is_admin_aal2()) and p.patient_id = any(p_ids[1:20])
        and p.captured_on is not null
      order by p.patient_id,p.captured_on desc,p.created_at desc,p.id
  )
  select d.patient_id from dated as d group by d.patient_id
    having count(*) >= 3 and (array_agg(d.area_cm2 order by d.captured_on desc))[1] is null;
$$;
revoke all on function public.photo_review_queue(bigint[]) from public,anon,authenticated,service_role;
grant execute on function public.photo_review_queue(bigint[]) to authenticated;
