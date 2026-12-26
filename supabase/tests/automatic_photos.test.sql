-- Disposable local database only. Synthetic identities, rows and dates, no media.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select ok(not has_function_privilege('anon','public.confirm_initial_photo_date(uuid,date)','execute'),'no anonymous date confirmation');
select ok(not has_function_privilege('anon','private.confirm_initial_photo_date(uuid,date)','execute'),'anonymous cannot invoke the helper');
select ok(not has_function_privilege('anon','public.photo_review_queue(bigint[])','execute'),'no anonymous reminder access');
select ok(has_function_privilege('authenticated','public.confirm_initial_photo_date(uuid,date)','execute'),'authenticated can request date confirmation');
select ok(has_function_privilege('authenticated','public.photo_review_queue(bigint[])','execute'),'authenticated can request the scoped queue');
select ok(not has_function_privilege('service_role','public.confirm_initial_photo_date(uuid,date)','execute'),'no confirmation with a service token');
select ok(not has_function_privilege('service_role','public.photo_review_queue(bigint[])','execute'),'no queue access with a service token');

insert into auth.users(id,email,aud,role) values
  ('11111111-1111-4111-8111-111111111111','auto-staff@example.invalid','authenticated','authenticated'),
  ('22222222-2222-4222-8222-222222222222','auto-first@example.invalid','authenticated','authenticated'),
  ('33333333-3333-4333-8333-333333333333','auto-second@example.invalid','authenticated','authenticated');
insert into private.admin_users(user_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.pacientes(id,nome,sexo,idade,tipo_diabetes,grau_lesao,tempo_lesao,localizacao_quadrante,whatsapp,termo_consentimento,foto_path) values
  (-82001,'Teste Um','F',40,'Tipo 2','Grau 1','2 semanas','Pé esquerdo','85999999999',true,'auto-original.jpg'),
  (-82002,'Teste Dois','M',51,'Tipo 1','Grau 1','2 semanas','Pé direito','85999999999',true,'auto-other.jpg');
insert into private.portal_links(patient_id,user_id,login_code,invitation,approved_at) values
  (-82001,'22222222-2222-4222-8222-222222222222','AABB1122CCDD3344',null,now()),
  (-82002,'33333333-3333-4333-8333-333333333333','AABB1122CCDD3355',null,now());
-- Keep the initial upload date fixed and earlier than today's UTC date.
update public.patient_photos set created_at='2020-01-01T23:55:00Z'
  where patient_id in (-82001,-82002) and original;
select set_config('test.auto_first',(select id::text from public.patient_photos where patient_id=-82001 and original),true);
select set_config('test.auto_second',(select id::text from public.patient_photos where patient_id=-82002 and original),true);
insert into public.patient_photos(id,patient_id,object_path,captured_on,created_at,fingerprint) values
  ('44444444-4444-4444-8444-444444444444',-82001,'followup/44444444-4444-4444-8444-444444444444.jpg','2020-01-02','2020-01-02T12:00:00Z',repeat('a',64)),
  ('55555555-5555-4555-8555-555555555555',-82001,'followup/55555555-5555-4555-8555-555555555555.jpg','2020-01-03','2020-01-03T12:00:00Z',repeat('b',64)),
  ('66666666-6666-4666-8666-666666666666',-82001,'followup/66666666-6666-4666-8666-666666666666.jpg','2020-01-03','2020-01-03T14:00:00Z',repeat('c',64));

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select is((select count(*) from public.photo_review_queue(array[-82001]::bigint[])),0::bigint,'undated intake and repeated day do not produce three dates');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal1","sub":"22222222-2222-4222-8222-222222222222"}';
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,'2020-01-01'),false,'linked owner must use MFA');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"22222222-2222-4222-8222-222222222222"}';
select is(public.confirm_initial_photo_date(current_setting('test.auto_second')::uuid,'2020-01-01'),false,'owner cannot date another record');
select is(public.confirm_initial_photo_date('44444444-4444-4444-8444-444444444444','2020-01-01'),false,'follow-up cannot be redated');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,null),false,'missing date rejected');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,'1899-12-31'),false,'date below minimum rejected');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,(now() at time zone 'UTC')::date + 1),false,'future date rejected');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,'2020-01-02'),false,'past date after upload rejected');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,'2020-01-01'),true,'linked owner confirms intake date once at AAL2');
select is(public.confirm_initial_photo_date(current_setting('test.auto_first')::uuid,'2019-12-31'),false,'cannot overwrite confirmed date');
update public.patient_photos set captured_on='2019-12-31',area_cm2=2 where original;
select is((select captured_on from public.patient_photos where original),date '2020-01-01','direct update still blocked');
select is((select area_cm2 from public.patient_photos where original),null::numeric,'confirmation does not create a manual measurement');
select is((select count(*) from public.photo_review_queue(array[-82001]::bigint[])),0::bigint,'patient has no access to staff reminders');

set local request.jwt.claims = '{"role":"authenticated","aal":"aal1","sub":"11111111-1111-4111-8111-111111111111"}';
select is((select count(*) from public.photo_review_queue(array[-82001]::bigint[])),0::bigint,'staff reminders require MFA');
select is(public.confirm_initial_photo_date(current_setting('test.auto_second')::uuid,'2020-01-01'),false,'staff date confirmation requires MFA');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select is((select patient_id from public.photo_review_queue(array[-82001,-82002,-82001]::bigint[])),(-82001)::bigint,'one reminder for three dates even if the patient ID is repeated');
select is((select count(*) from public.photo_review_queue(array[-82002]::bigint[])),0::bigint,'other patient does not receive the reminder');
select is((select count(*) from public.photo_review_queue(array_fill((-82002)::bigint,array[20]) || array[-82001]::bigint[])),0::bigint,'queue considers at most the first twenty IDs');
update public.patient_photos set area_cm2=1.5 where id='55555555-5555-4555-8555-555555555555';
select is((select count(*) from public.photo_review_queue(array[-82001]::bigint[])),1::bigint,'older measured photo on the same day does not suppress a newer unmeasured photo');
update public.patient_photos set area_cm2=1.4 where id='66666666-6666-4666-8666-666666666666';
select is((select count(*) from public.photo_review_queue(array[-82001]::bigint[])),0::bigint,'latest measured photo clears the reminder');

-- Revoke while the second intake photo is still undated, isolating revocation from the write-once guard.
select is(public.manage_portal(-82002,'revoke',(public.manage_portal(-82002,'status')->>'revision')::uuid)->>'status','none','staff revokes second account');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"33333333-3333-4333-8333-333333333333"}';
select is(public.confirm_initial_photo_date(current_setting('test.auto_second')::uuid,'2020-01-01'),false,'revoked account cannot confirm its prior intake photo');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select is(public.confirm_initial_photo_date(current_setting('test.auto_second')::uuid,'2020-01-01'),true,'authorized staff can confirm the still-undated intake');
select * from finish();
rollback;
