-- Research-only models, with immutable input revisions and an activation log.
create table private.training_runs (
 id integer generated always as identity primary key,
 actor uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 model jsonb not null,
 metrics jsonb not null,
 revisions jsonb not null,
 cohorts jsonb not null
);
create table private.training_choices (
 id integer generated always as identity primary key,
 actor uuid not null, selected_at timestamptz not null default clock_timestamp(),
 run_id integer references private.training_runs(id)
);
create index training_choices_run on private.training_choices(run_id);
alter table private.training_runs enable row level security;
alter table private.training_choices enable row level security;
revoke all on private.training_runs,private.training_choices from public,anon,authenticated,service_role;
revoke all on sequence private.training_runs_id_seq,private.training_choices_id_seq from public,anon,authenticated,service_role;

create function private.training_snapshot()
returns jsonb language sql stable security invoker set search_path=''
as $$
 select coalesce(jsonb_object_agg(id,revision),'{}') from private.training_images where status='approved'
$$;

create function private.training_test_free(cohort jsonb)
returns boolean language sql stable security invoker set search_path=''
as $$
 select not exists (
  select from private.training_runs old, jsonb_each_text(cohort) p
  where old.metrics->>'testDice' is not null and p.value='teste' and old.cohorts->>p.key='teste'
 )
$$;

create function private.training_versions()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare snapshot jsonb; selected integer;
begin
 if auth.uid() is null or not private.is_admin_aal2() then return '[]'; end if;
 snapshot:=private.training_snapshot();
 select run_id into selected from private.training_choices order by id desc limit 1;
 return (select coalesce(jsonb_agg(jsonb_build_object(
  'id',id,'at',created_at,'metrics',metrics,'model',model,
  'active',coalesce(id=selected,false) and snapshot @> revisions,
  'current',snapshot @> revisions,'datasetMatch',revisions=snapshot,
  'allowTest',revisions=snapshot and metrics->>'testDice' is null and private.training_test_free(cohorts))
  order by id desc),'[]') from private.training_runs);
end $$;

create function private.training_register(p_model jsonb,p_metrics jsonb,p_revisions jsonb)
returns boolean language plpgsql volatile security definer set search_path=''
as $$
declare
 cohort jsonb;
 k text;
 mkeys constant text[]:=array['trainCount','validationCount','testCount','dice','iou','coverage','baselineDice','agreement','testDice'];
begin
 if auth.uid() is null or not private.is_admin_aal2() or p_model is null or p_metrics is null or p_revisions is null
    or jsonb_typeof(p_model)<>'object' or jsonb_typeof(p_metrics)<>'object'
    or jsonb_typeof(p_revisions)<>'object'
    or octet_length(p_model::text)>4096 or octet_length(p_metrics::text)>2048
    or not (p_metrics ?& mkeys) or p_metrics - mkeys <> '{}'
    or not (p_model ?& array['version','threshold','weights']) or p_model-array['version','weights','threshold']<>'{}'
    or p_model->'version'<>'1' or jsonb_typeof(p_model->'weights')<>'array'
    or jsonb_typeof(p_model->'threshold')<>'number'
    or (p_model->>'threshold')::numeric not in (0.3,0.35,0.4,0.45,0.5,0.55,0.6,0.65,0.7)
 then return false; end if;
 if jsonb_array_length(p_model->'weights')<>12 or exists (
  select from jsonb_array_elements(p_model->'weights') w where jsonb_typeof(w)<>'number'
    or abs(w::text::numeric)>100) then return false; end if;
 foreach k in array array['dice','iou','coverage','baselineDice','agreement','testDice'] loop
  if k='testDice' and p_metrics->k='null' then continue; end if;
  if jsonb_typeof(p_metrics->k)<>'number' or (p_metrics->>k)::numeric not between 0 and 1 then return false; end if;
 end loop;
 perform pg_advisory_xact_lock(1787593302,3190531);
 perform 1 from private.admin_users where user_id=auth.uid() for share;
 if not found or private.training_snapshot()<>p_revisions then return false; end if;
 select jsonb_object_agg(substr(annotation->>'patient',2)::integer, annotation->>'split')
 into cohort from private.training_images where status='approved';
 if cohort is null or exists (
  select from private.training_runs old,jsonb_each_text(cohort) p
  where old.cohorts ? p.key and old.cohorts->>p.key<>p.value)
 then return false; end if;
 if exists (select from (values ('treino','trainCount'),('validacao','validationCount'),('teste','testCount')) s(group_id,field)
   where jsonb_typeof(p_metrics->field)<>'number' or (p_metrics->>field)::int<1
    or (p_metrics->>field)::int<>(select count(*) from private.training_images i where i.status='approved' and i.annotation->>'split'=group_id))
 then return false; end if;
 if p_metrics->>'testDice' is not null then
   if not private.training_test_free(cohort) or not exists (
     select from private.training_runs where model=p_model and revisions=p_revisions and metrics->>'testDice' is null
      and metrics-'testDice'=p_metrics-'testDice')
   then return false; end if;
 elsif exists (select from private.training_runs where model=p_model and revisions=p_revisions and metrics->>'testDice' is null)
 then return false; end if;
 insert into private.training_runs(actor,model,metrics,revisions,cohorts)
   values(auth.uid(),p_model,p_metrics,p_revisions,cohort);
 return true;
exception when data_exception then return false;
end $$;

create function private.training_activate(p_version integer)
returns boolean language plpgsql volatile security definer set search_path=''
as $$
begin
 if auth.uid() is null or not private.is_admin_aal2() or p_version is null then return false; end if;
 perform pg_advisory_xact_lock(1787593302,3190531);
 perform 1 from private.admin_users where user_id=auth.uid() for share;
 if not found or (p_version<>0 and not exists (
  select from private.training_runs where id=p_version and private.training_snapshot() @> revisions))
 then return false; end if;
 insert into private.training_choices(actor,run_id) values(auth.uid(),nullif(p_version,0));
 return true;
end $$;

create function public.training_versions()
returns jsonb language sql stable security invoker set search_path=''
as $$ select private.training_versions() $$;
create function public.training_register(p_model jsonb,p_metrics jsonb,p_revisions jsonb)
returns boolean language sql volatile security invoker set search_path=''
as $$ select private.training_register(p_model,p_metrics,p_revisions) $$;
create function public.training_activate(p_version integer)
returns boolean language sql volatile security invoker set search_path=''
as $$ select private.training_activate(p_version) $$;

revoke all on function private.training_snapshot(), private.training_test_free(jsonb),
 private.training_versions(),private.training_register(jsonb,jsonb,jsonb),private.training_activate(integer),
 public.training_versions(),public.training_register(jsonb,jsonb,jsonb),public.training_activate(integer)
 from public,anon,authenticated,service_role;
grant execute on function private.training_versions(),private.training_register(jsonb,jsonb,jsonb),private.training_activate(integer),
 public.training_versions(),public.training_register(jsonb,jsonb,jsonb),public.training_activate(integer)
 to authenticated;
