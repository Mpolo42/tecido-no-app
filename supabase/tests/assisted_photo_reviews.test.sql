-- Local disposable database only. Synthetic users and polygons, no media.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select ok((select relrowsecurity from pg_class where oid = 'private.photo_reviews'::regclass),'RLS on private contours');
select ok(not has_table_privilege(role_name,'private.photo_reviews','select,insert,update,delete'),
  role_name || ' has no direct review access')
  from unnest(array['anon','authenticated','service_role']) as roles(role_name);
select ok(not has_function_privilege('anon',sig,'execute') and not has_function_privilege('service_role',sig,'execute')
  and has_function_privilege('authenticated',sig,'execute'),sig || ' has explicit authenticated execution only')
  from unnest(array[
    'public.photo_review_status(bigint)','private.photo_review_status(bigint)',
    'public.pending_photo_reviews()','private.pending_photo_reviews()',
    'public.request_photo_review(uuid)','private.request_photo_review(uuid)',
    'public.save_photo_review(uuid,date,numeric,jsonb)','private.save_photo_review(uuid,date,numeric,jsonb)'
  ]) as api(sig);
select ok(not has_function_privilege('authenticated','private.valid_photo_review(jsonb,numeric)','execute')
  and not has_function_privilege('authenticated','private.invalidate_photo_review()','execute'),
  'validation and trigger functions are internal');
select ok(not exists (select from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('photo_review_status','pending_photo_reviews','request_photo_review','save_photo_review','photo_review_queue')
    and prosecdef), 'exposed review functions are invokers');

insert into auth.users(id,email,aud,role) values
  ('11111111-1111-4111-8111-111111111111','review-staff@example.invalid','authenticated','authenticated'),
  ('22222222-2222-4222-8222-222222222222','review-first@example.invalid','authenticated','authenticated'),
  ('33333333-3333-4333-8333-333333333333','review-second@example.invalid','authenticated','authenticated');
insert into private.admin_users(user_id) values ('11111111-1111-4111-8111-111111111111');
insert into public.pacientes(id,nome,sexo,idade,tipo_diabetes,grau_lesao,tempo_lesao,localizacao_quadrante,whatsapp,termo_consentimento)
  values (-83001,'Teste Um','F',40,'Tipo 2','Grau 1','2 semanas','Pé esquerdo','85999999999',true),
         (-83002,'Teste Dois','M',51,'Tipo 1','Grau 1','2 semanas','Pé direito','85999999999',true);
insert into private.portal_links(patient_id,user_id,login_code,invitation,approved_at) values
  (-83001,'22222222-2222-4222-8222-222222222222','AABB1122CCDD3344',null,now()),
  (-83002,'33333333-3333-4333-8333-333333333333','AABB1122CCDD3355',null,null);

insert into public.patient_photos(id,patient_id,object_path,captured_on,created_at,fingerprint)
  select id::uuid,patient,'followup/' || id || '.jpg',day::date,'2020-01-04T12:00:00Z',repeat(substr(id,1,1),64)
    from (values
      ('44444444-4444-4444-8444-444444444444',-83001,'2020-01-01'),
      ('55555555-5555-4555-8555-555555555555',-83001,'2020-01-02'),
      ('66666666-6666-4666-8666-666666666666',-83001,'2020-01-03'),
      ('77777777-7777-4777-8777-777777777777',-83002,'2020-01-01')
    ) as photos(id,patient,day);

-- 20 by 10 pixels. A 20-pixel scale for 2 cm makes the rectangle 2 cm².
select set_config('test.shape','{"width":640,"height":480,"points":[{"x":10,"y":10},{"x":30,"y":10},{"x":30,"y":20},{"x":10,"y":20}],"scale":[],"reference":null,"visit":"V0001","assisted":true}',true);
select set_config('test.measured',(current_setting('test.shape')::jsonb ||
  '{"scale":[{"x":40,"y":30},{"x":40,"y":50}],"reference":2,"assisted":false}'::jsonb)::text,true);
select set_config('test.photo','66666666-6666-4666-8666-666666666666',true);
select ok(private.valid_photo_review(current_setting('test.shape')::jsonb,null),'valid unscaled contour');
select ok(private.valid_photo_review(current_setting('test.measured')::jsonb,2),'valid scale and area');
select ok(private.valid_photo_review(current_setting('test.measured')::jsonb || '{"reference":1,"visit":""}',0.5),
  'ruler and blank visit accepted');
select ok(not private.valid_photo_review(current_setting('test.shape')::jsonb || patch::jsonb,null),
  'reject ' || description)
from (values
  ('{"name":"x"}','unexpected property'),
  ('{"visit":"patient"}','invalid visit'),
  ('{"visit":null}','null visit'),
  ('{"visit":"V123456789"}','long visit'),
  ('{"width":-1}','negative size'),
  ('{"width":"640"}','numeric string'),
  ('{"height":100.5}','fractional dimension'),
  ('{"height":100000}','oversized photo'),
  ('{"assisted":1}','non-boolean origin'),
  ('{"points":null}','missing polygon'),
  ('{"points":[{"x":0,"y":1},{"x":10,"y":1}]}','two vertices'),
  ('{"points":[{"x":0,"y":0,"secret":1},{"x":10,"y":0},{"x":10,"y":10}]}','extra point property'),
  ('{"points":[{"x":0,"y":0},{"x":10,"y":0},{"x":10,"y":481}]}','outside dimension'),
  ('{"points":[{"x":0,"y":0},{"x":10,"y":0},{"x":10,"y":null}]}','null coordinate'),
  ('{"points":[{"x":0,"y":0},{"x":10,"y":0},{"x":10,"y":10},{"x":10,"y":10}]}','duplicate vertex'),
  ('{"points":[{"x":0,"y":0},{"x":30,"y":20},{"x":30,"y":0},{"x":0,"y":10}]}','self-intersection'),
  ('{"points":[{"x":0,"y":0},{"x":1,"y":0},{"x":0,"y":1}]}','subpixel area'),
  ('{"scale":[{"x":0,"y":0},{"x":10,"y":0}]}','scale without measurement'),
  ('{"reference":1}','reference without measurement')
) as cases(patch,description);
select ok(not private.valid_photo_review((current_setting('test.shape')::jsonb - 'visit'),null),'all keys required');
select ok(not private.valid_photo_review(current_setting('test.shape')::jsonb ||
  jsonb_build_object('points',(select jsonb_agg(jsonb_build_object('x',v,'y',v)) from generate_series(1,257) v)),null),
  'more than 256 vertices');
select ok(not private.valid_photo_review(current_setting('test.measured')::jsonb ||
  '{"scale":[{"x":40,"y":30},{"x":40,"y":30}]}',2),'zero scale');
select ok(not private.valid_photo_review(current_setting('test.measured')::jsonb ||
  '{"scale":[{"x":40,"y":30},{"x":40,"y":40}]}',8),'scale below 10 pixels per cm');
select ok(not private.valid_photo_review(current_setting('test.measured')::jsonb,3),'reject area incompatible with polygon');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","aal":"aal1","sub":"22222222-2222-4222-8222-222222222222"}';
select is(public.request_photo_review(current_setting('test.photo')::uuid),false,'patient needs MFA');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"33333333-3333-4333-8333-333333333333"}';
select is(public.request_photo_review('77777777-7777-4777-8777-777777777777'),false,'pending link cannot request review');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"22222222-2222-4222-8222-222222222222"}';
select is(public.request_photo_review('77777777-7777-4777-8777-777777777777'),false,'cannot request another patient');
select is(public.request_photo_review(gen_random_uuid()),false,'unknown photo cannot be requested');
select is(public.request_photo_review(current_setting('test.photo')::uuid),true,'can request own review');
select is(public.request_photo_review(current_setting('test.photo')::uuid),true,'repeated request succeeds');
select is((select count(*) from public.photo_review_status(-83001)),1::bigint,'only one request is stored');
select ok((select requested and not reviewed and review is null from public.photo_review_status(-83001)),'patient sees status only');
select is((select count(*) from public.pending_photo_reviews()),0::bigint,'patient cannot access staff list');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-03',null,current_setting('test.shape')::jsonb),
  false,'patient may not validate own contour');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal1","sub":"11111111-1111-4111-8111-111111111111"}';
select is((select count(*) from public.pending_photo_reviews()),0::bigint,'staff list requires MFA');
select is((select count(*) from public.photo_review_status(-83001)),0::bigint,'staff status requires MFA');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-03',null,current_setting('test.shape')::jsonb),
  false,'staff saving requires MFA');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select is((select patient_id from public.pending_photo_reviews() where patient_id=-83001),(-83001)::bigint,'staff sees request');
select is((select patient_id from public.photo_review_queue(array[-83001]::bigint[])),(-83001)::bigint,'automatic reminder before review');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-05',null,current_setting('test.shape')::jsonb),
  false,'cannot date after upload');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-01',2,current_setting('test.shape')::jsonb),
  false,'cannot submit physical area without reference');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-01',null,null),false,'cannot save null review');
select is((select captured_on from public.patient_photos where id=current_setting('test.photo')::uuid),date '2020-01-03',
  'failed saves preserve earlier date');
select ok((select requested from public.photo_review_status(-83001)),'invalid save preserves request');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-03',null,current_setting('test.shape')::jsonb),
  true,'staff saves unscaled review');
select ok((select not requested and reviewed and review = current_setting('test.shape')::jsonb from public.photo_review_status(-83001)),
  'staff can reopen points and request is resolved');
select is((select count(*) from public.pending_photo_reviews() where patient_id=-83001),0::bigint,'no pending request after save');
select is((select count(*) from public.photo_review_queue(array[-83001]::bigint[])),0::bigint,'reviewed without area clears automatic reminder');
select is((select area_cm2 from public.patient_photos where id=current_setting('test.photo')::uuid),null::numeric,'no invented area');
select is(public.save_photo_review('44444444-4444-4444-8444-444444444444','2020-01-01',null,current_setting('test.shape')::jsonb),
  false,'same visit may not span different dates on one lesion');
select is(public.save_photo_review('77777777-7777-4777-8777-777777777777','2020-01-01',null,current_setting('test.shape')::jsonb),
  true,'visit scoped per lesion');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"22222222-2222-4222-8222-222222222222"}';
select ok((select not requested and reviewed and review is null from public.photo_review_status(-83001)),
  'only staff sees the geometry or visit code');
select is((select count(*) from public.photo_review_status(-83002)),0::bigint,'other patient is private');
select is(public.request_photo_review(current_setting('test.photo')::uuid),true,'may ask for a second review');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select ok((select requested and reviewed and review is not null from public.photo_review_status(-83001)),'request preserves prior contour');
select is(public.request_photo_review('44444444-4444-4444-8444-444444444444'),true,'staff can request another photo');
select is((select count(*) from public.pending_photo_reviews() where patient_id=-83001),1::bigint,'pending list deduplicates lesions');
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-03',2,current_setting('test.measured')::jsonb),
  true,'staff saves scaled contour');
select is((select area_cm2 from public.patient_photos where id=current_setting('test.photo')::uuid),2::numeric,'measurement saved with contour');
select is(public.save_photo_review('55555555-5555-4555-8555-555555555555','2020-01-03',null,current_setting('test.shape')::jsonb),
  true,'two views on the same date may share a visit');
update public.patient_photos set area_cm2=null where id=current_setting('test.photo')::uuid;
select is((select count(*) from public.photo_review_status(-83001) where photo_id=current_setting('test.photo')::uuid),0::bigint,
  'old clients changing a measure invalidate the contour');
select is(public.manage_portal(-83001,'revoke',(public.manage_portal(-83001,'status')->>'revision')::uuid)->>'status','none','revoke patient');
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"22222222-2222-4222-8222-222222222222"}';
select is(public.request_photo_review(current_setting('test.photo')::uuid),false,'revoked user may not request');
select is((select count(*) from public.photo_review_status(-83001)),0::bigint,'revoked user may not see status');
reset role;
delete from private.admin_users where user_id='11111111-1111-4111-8111-111111111111';
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","aal":"aal2","sub":"11111111-1111-4111-8111-111111111111"}';
select is(public.save_photo_review(current_setting('test.photo')::uuid,'2020-01-03',2,current_setting('test.measured')::jsonb),
  false,'former staff cannot save with a previously valid MFA token');
select is(public.request_photo_review(current_setting('test.photo')::uuid),false,'former staff cannot request reviews');
select is((select count(*) from public.photo_review_status(-83001)),0::bigint,'former staff cannot read contours');
reset role;
update public.patient_photos set captured_on='2019-12-31' where id='44444444-4444-4444-8444-444444444444';
select ok(exists(select from private.photo_reviews where photo_id='44444444-4444-4444-8444-444444444444'
  and requested_at is not null),'date correction retains the open request for the same lesion and file');
update public.patient_photos set patient_id=-83002 where id='44444444-4444-4444-8444-444444444444';
select ok(not exists(select from private.photo_reviews where photo_id='44444444-4444-4444-8444-444444444444'),
  'an internal transfer cannot move a patient request between lesions');
delete from public.pacientes where id in (-83001,-83002);
select is((select count(*) from private.photo_reviews),0::bigint,'cascade removes requests and reviews');
select * from finish();
rollback;
