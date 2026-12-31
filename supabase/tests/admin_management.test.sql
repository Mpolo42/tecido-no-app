-- Run only against a disposable Supabase database. No mail or media is sent.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select ok(not has_table_privilege(r, 'private.' || t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
          r || ' cannot read or change ' || t || ' directly')
from unnest(array['anon','authenticated','service_role']) r
cross join unnest(array['admin_users','admin_events','admin_invitations']) t;
select ok((select relrowsecurity from pg_class where oid=('private.' || t)::regclass), t || ' has RLS')
from unnest(array['admin_users','admin_events','admin_invitations']) t;
select ok(not p.prosecdef and not has_function_privilege('anon',p.oid,'execute')
  and has_function_privilege('authenticated',p.oid,'execute') = (proname <> 'admin_invite_finish')
  and has_function_privilege('service_role',p.oid,'execute') = (proname = 'admin_invite_finish'),
  proname || ' uses invoker security with explicit role grants')
from pg_proc p where pronamespace='public'::regnamespace
  and proname in ('superadmin_access','admin_directory','admin_manage','admin_invite_start','admin_invite_finish');

insert into auth.users(id,email,aud,role,email_confirmed_at,last_sign_in_at)
select id::uuid, email, 'authenticated', 'authenticated', case when confirmed then now() end, now()
from (values
  ('11111111-1111-4111-8111-111111111111','owner@example.org',true),
  ('22222222-2222-4222-8222-222222222222','team@example.org',true),
  ('33333333-3333-4333-8333-333333333333','patient@example.org',true),
  ('44444444-4444-4444-8444-444444444444','reviewer@example.org',true),
  ('55555555-5555-4555-8555-555555555555','unconfirmed@example.org',false),
  ('66666666-6666-4666-8666-666666666666','pending@example.org',false),
  ('77777777-7777-4777-8777-777777777777','blocked@example.org',true),
  ('88888888-8888-4888-8888-888888888888','0123456789abcdef@acesso.tecidono.invalid',true)
) accounts(id,email,confirmed);
update auth.users set invited_at=now(), last_sign_in_at=null where email='pending@example.org';
update auth.users set banned_until=now()+interval '2 days' where email='blocked@example.org';
insert into auth.sessions(id,user_id,aal,created_at,updated_at,not_after) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','11111111-1111-4111-8111-111111111111','aal2',now(),now(),null),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','22222222-2222-4222-8222-222222222222','aal2',now(),now(),null),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','11111111-1111-4111-8111-111111111111','aal2',now(),now(),now()-interval '1 hour');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values
  (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','totp','verified',now(),now()),
  (gen_random_uuid(),'22222222-2222-4222-8222-222222222222','totp','unverified',now(),now());
insert into private.admin_users(user_id,superadmin) values ('11111111-1111-4111-8111-111111111111',true);
select throws_ok($$insert into private.admin_users(user_id,superadmin)
  values ('22222222-2222-4222-8222-222222222222',true)$$,'23505',null,'the database permits only one owner');
insert into public.pacientes(id,nome,sexo,idade,tipo_diabetes,grau_lesao,tempo_lesao,localizacao_quadrante,whatsapp,termo_consentimento,foto_path)
  values (-71001,'Paciente Sintético','F',40,'Tipo 2','Grau 1','2 semanas','Pé esquerdo','85999999999',true,'admin-test.jpg');
insert into private.portal_links(patient_id,user_id,invitation,login_code,approved_at)
  values (-71001,'33333333-3333-4333-8333-333333333333',null,'AABB1122CCDD3344',now());
insert into private.training_reviewers(user_id) values ('44444444-4444-4444-8444-444444444444');
insert into private.training_images(id,path,width,height,sha256) values ('I7001','I7001.jpg',600,400,repeat('a',64));
insert into storage.objects(bucket_id,name) values ('fotos-lesoes','admin-test.jpg'), ('research-training','I7001.jpg');

-- Always use the same claims when replaying the open session before and after revocation.
set local test.owner = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"}';
set local test.team = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2","session_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2","user_metadata":{"superadmin":true,"email":"owner@example.org"}}';
create function pg_temp.member(p_email text) returns jsonb language sql as $$
  select m from jsonb_array_elements(public.admin_directory()->'members') m where m->>'email'=p_email
$$;
create function pg_temp.team_revision() returns uuid language sql as $$
  select (pg_temp.member('team@example.org')->>'revision')::uuid
$$;
set local role authenticated;
select set_config('request.jwt.claims',current_setting('test.team'),true);
select is(public.superadmin_access(),false,'editable profile data grants nothing');
select throws_ok($$select public.admin_manage('add','team@example.org')$$,'42501',null,'no self-promotion');
select throws_ok($$update private.admin_users set superadmin=true$$,'42501',null,'direct promotion denied');
select throws_ok($$select public.admin_directory()$$,'42501',null,'directory is private');
select set_config('request.jwt.claims',(current_setting('test.owner')::jsonb - 'session_id')::text,true);
select is(public.superadmin_access(),false,'a session ID is required');
select set_config('request.jwt.claims',replace(current_setting('test.owner'),'aaaaaaaaaaa1','aaaaaaaaaaa2'),true);
select is(public.superadmin_access(),false,'another user’s session does not qualify');
select set_config('request.jwt.claims',replace(current_setting('test.owner'),'aaaaaaaaaaa1','aaaaaaaaaaa3'),true);
select is(public.superadmin_access(),false,'expired session is rejected');
reset role;
update auth.sessions set aal='aal1' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
set local role authenticated;
select set_config('request.jwt.claims',current_setting('test.owner'),true);
select is(public.superadmin_access(),false,'AAL2 token cannot outlive server-side MFA downgrade');
reset role;
update auth.sessions set aal='aal2' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
set local role authenticated;
select set_config('request.jwt.claims',replace(current_setting('test.owner'),'aal2','aal1'),true);
select is(public.superadmin_access(),false,'owner must complete MFA');
select throws_ok($$select public.admin_directory()$$,'42501',null,'MFA before directory');
select throws_ok($$select public.admin_manage('add','team@example.org')$$,'42501',null,'MFA before grant');
select throws_ok($$select public.admin_invite_start('invite@example.org')$$,'42501',null,'MFA before invitation');

select set_config('request.jwt.claims',current_setting('test.owner'),true);
select ok(public.superadmin_access(),'owner with active session and MFA');
select ok(pg_temp.member('owner@example.org') @> '{"superadmin":true,"suspended":false,"mfa":true}',
  'directory identifies owner and verified MFA');
select is(public.admin_manage(action,'owner@example.org',(pg_temp.member('owner@example.org')->>'revision')::uuid),
  'protected','owner is protected from ' || action) from unnest(array['suspend','remove']) action;
select is(public.admin_manage('add',email),'ineligible','ineligible account ' || email)
from unnest(array['patient@example.org','reviewer@example.org','unconfirmed@example.org',
                 'blocked@example.org','0123456789abcdef@acesso.tecidono.invalid']) email;
select is(public.admin_manage('add','invite@example.org'),'not_found','missing account needs separate invitation');
select is(public.admin_manage('add','pending@example.org'),'invite_pending','unconfirmed invite grants no access');
select is(public.admin_manage('add','  TEAM@EXAMPLE.ORG  '),'added','email lookup ignores case and surrounding spaces');
select is(public.admin_manage('add','team@example.org'),'already_admin','grant cannot be duplicated');
select ok(pg_temp.member('team@example.org') @> '{"superadmin":false,"suspended":false,"mfa":false}'
  and pg_temp.member('team@example.org')->>'last_sign_in_at' is not null,'staff login shown, unverified factor is not MFA');
select is(jsonb_array_length(public.admin_directory()->'members'),2,'only approved staff in directory');
select set_config('test.active_revision',pg_temp.team_revision()::text,true);
select is(public.admin_manage('remove','team@example.org',null),'stale','missing revision cannot remove');

select set_config('request.jwt.claims',current_setting('test.team'),true);
select ok(public.admin_access() and public.training_access(),'grant enables clinical and training access');
select is(public.superadmin_access(),false,'normal admin is not the owner');
select throws_ok($$select public.admin_directory()$$,'42501',null,'normal admin cannot inspect directory');
select throws_ok($$select public.admin_manage('remove','owner@example.org')$$,'42501',null,'normal admin cannot remove owner');
select throws_ok($$select public.admin_invite_start('invite@example.org')$$,'42501',null,'normal admin cannot invite');
select is((select count(*) from public.pacientes where id=-71001),1::bigint,'active staff reads patient');
select is((select count(*) from public.patient_photos where patient_id=-71001),1::bigint,'active staff reads history');
select is((select count(*) from storage.objects where name in ('admin-test.jpg','I7001.jpg')),2::bigint,'both buckets accessible');
set local role service_role;
select is(public.portal_upload(-71001,'22222222-2222-4222-8222-222222222222','followup/11111111-1111-4111-8111-111111111111.jpg',
  repeat('c',64),'2025-01-01',false),'allowed','reserve upload before suspension');
set local role authenticated;
select set_config('request.jwt.claims',current_setting('test.owner'),true);
select is(public.admin_manage('suspend','team@example.org',pg_temp.team_revision()),'suspended','owner suspends staff');
select is(public.admin_manage('add','team@example.org'),'already_admin','repeated grant cannot bypass suspension');
select ok((pg_temp.member('team@example.org')->>'suspended')::boolean,'suspended entry remains listed');
select is(public.admin_manage('reactivate','team@example.org',current_setting('test.active_revision')::uuid),
  'stale','stale tab cannot undo suspension');
select set_config('request.jwt.claims',current_setting('test.team'),true);
select is(public.admin_access(),false,'suspension blocks an existing session');
select is(public.training_access(),false,'suspension blocks training');
select is((select count(*) from public.pacientes where id=-71001),0::bigint,'suspension blocks clinical data');
select is((select count(*) from public.patient_photos where patient_id=-71001),0::bigint,'suspension blocks photo history');
select is((select count(*) from storage.objects where name in ('admin-test.jpg','I7001.jpg')),0::bigint,'suspension blocks both buckets');
with modified as (update public.pacientes set nome='Indevido' where id=-71001 returning id)
select is((select count(*) from modified),0::bigint,'suspension blocks updates');
set local role service_role;
select is(public.portal_upload(-71001,'22222222-2222-4222-8222-222222222222','followup/11111111-1111-4111-8111-111111111111.jpg',
  repeat('c',64),'2025-01-01',true),'denied','suspension prevents completion of an earlier upload');
set local role authenticated;
select set_config('request.jwt.claims',current_setting('test.owner'),true);
select is(public.admin_manage('reactivate','team@example.org',pg_temp.team_revision()),'reactivated','owner restores staff');
select set_config('request.jwt.claims',current_setting('test.team'),true);
select ok(public.admin_access() and public.training_access(),'staff permissions restored');
select set_config('request.jwt.claims',current_setting('test.owner'),true);
select is(public.admin_manage('remove','team@example.org',pg_temp.team_revision()),'removed','owner revokes access');
select is(pg_temp.member('team@example.org'),null::jsonb,'removed user is no longer listed');
select set_config('request.jwt.claims',current_setting('test.team'),true);
select is(public.admin_access(),false,'removal blocks an existing session');
select is(public.training_access(),false,'removed staff cannot use training');
select is((select count(*) from public.pacientes where id=-71001),0::bigint,'removal blocks clinical data');
select is((select count(*) from storage.objects where name in ('admin-test.jpg','I7001.jpg')),0::bigint,'removal blocks both buckets');
reset role;
select is((select count(*) from auth.users where email='team@example.org'),1::bigint,'removal preserves account');

set local role authenticated;
select set_config('request.jwt.claims',current_setting('test.owner'),true);
select is((select array_agg(e->>'action' order by (e->>'id')::bigint)
  from jsonb_array_elements(public.admin_directory()->'events') e
  where e->>'target_email'='team@example.org' and e->>'actor_email'='owner@example.org' and e->>'occurred_at' is not null),
  array['add','suspend','reactivate','remove'],'audit of successful changes survives removal and excludes stale attempts');
select is(jsonb_array_length(public.admin_directory((public.admin_directory()->'events'->0->>'id')::bigint)->'events'),
  jsonb_array_length(public.admin_directory()->'events')-1,'audit cursor excludes the last seen entry');
select throws_ok($$delete from private.admin_events$$,'42501',null,'even owner cannot erase audit');
select is(public.admin_invite_start('team@example.org'),null::uuid,'confirmed account cannot be invited');
select is(public.admin_invite_start('0123456789abcdef@acesso.tecidono.invalid'),null::uuid,'internal alias cannot be invited');
select is(public.admin_invite_start('nonexistent@acesso.tecidono.invalid'),null::uuid,'even unused patient aliases are reserved');
select is(public.admin_invite_start('bad..address@example.org'),null::uuid,'server rejects malformed invitation target');
select set_config('test.sent',public.admin_invite_start('invite@example.org')::text,true);
select is(public.admin_invite_start(' INVITE@example.org '),null::uuid,'rapid repeat invitations are blocked');
reset role;
update private.admin_invitations set created_at=now()-interval '59 seconds'
  where id=current_setting('test.sent')::uuid;
set local role authenticated;
select is(public.admin_invite_start('invite@example.org'),null::uuid,'resend blocked at 59 seconds');
reset role;
update private.admin_invitations set created_at=now()-interval '60 seconds'
  where id=current_setting('test.sent')::uuid;
set local role authenticated;
select ok(public.admin_invite_start('INVITE@example.org') is not null,'superadmin may resend at 60 seconds');
select set_config('test.failed',public.admin_invite_start('failed@example.org')::text,true);
select throws_ok($$select public.admin_invite_finish(current_setting('test.sent')::uuid,true)$$,
  '42501',null,'browser cannot forge dispatch status');
set local role service_role;
select ok(public.admin_invite_finish(current_setting('test.sent')::uuid,true),'service records accepted delivery');
select is(public.admin_invite_finish(current_setting('test.sent')::uuid,false),false,'cannot rewrite invitation outcome');
select ok(public.admin_invite_finish(current_setting('test.failed')::uuid,false),'service records failure');
set local role authenticated;
select is(jsonb_array_length(public.admin_directory()->'members'),1,'invitation alone grants no admin rights');
select ok(public.admin_directory()->'events' @> '[{"target_email":"invite@example.org","action":"invite_requested"},
    {"target_email":"invite@example.org","action":"invite_sent"},{"target_email":"failed@example.org","action":"invite_failed"}]',
  'audit distinguishes request, delivery and failure');
select is(public.admin_invite_start('failed@example.org'),null::uuid,'failure does not reset the throttle');
select is(public.admin_manage('add','team@example.org'),'added','revoked staff can be explicitly added again');
select is(public.admin_manage('remove','team@example.org',current_setting('test.active_revision')::uuid),
  'stale','old revision cannot remove a new grant for the same login');
select is(public.admin_manage('suspend','team@example.org',pg_temp.team_revision()),'suspended','new grant may be suspended');
select is(public.admin_manage('remove','team@example.org',pg_temp.team_revision()),'removed','suspended grant may be revoked');
select ok(public.admin_invite_start('pending@example.org') is not null,'can resend an unconfirmed invitation');
select is((select count(public.admin_invite_start('person' || i || '@example.org')) from generate_series(1,6) i),
  6::bigint,'up to ten email requests per hour including failed deliveries and resends');
select is(public.admin_invite_start('overquota@example.org'),null::uuid,'global invitation limit enforced across addresses');
select is(public.admin_manage('add','team@example.org'),'added','invitation quota does not prevent staff management');
select is(public.admin_manage('remove','team@example.org',pg_temp.team_revision()),'removed','revocation remains available at quota');
select is(jsonb_array_length(public.admin_directory()->'events'),20,'history page is bounded');
select set_config('test.cursor',public.admin_directory()->>'next_before',true);
select ok((current_setting('test.cursor')::bigint)=(public.admin_directory()->'events'->-1->>'id')::bigint,
  'cursor points to the last event displayed');
select is(jsonb_array_length(public.admin_directory(current_setting('test.cursor')::bigint)->'events'),1,
  'remaining history available on the second page');
select is(public.admin_directory(current_setting('test.cursor')::bigint)->>'next_before',null::text,
  'last history page has no further cursor');
reset role;
delete from auth.sessions where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
set local role authenticated;
select is(public.superadmin_access(),false,'revoked owner session cannot reuse an AAL2 token');
select throws_ok($$select public.admin_manage('add','team@example.org')$$,'42501',null,'expired owner cannot grant access');
select * from finish();
rollback;
