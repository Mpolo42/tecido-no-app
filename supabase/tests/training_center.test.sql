-- Synthetic identities and metadata only. Run with supabase test db --local.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select ok(not has_table_privilege(r, 'private.' || t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  r || ' cannot read, create, mutate or erase ' || t)
from unnest(array['anon','authenticated','service_role']) r
cross join unnest(array['training_images','training_reviewers','training_authors','training_history']) t;
select ok((select bool_and(relrowsecurity) from pg_class
  where relnamespace='private'::regnamespace and relname like 'training_%' and relkind='r'),
  'all research tables use RLS');
select ok(not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('service_role',p.oid,'execute')
      and (p.pronamespace <> 'public'::regnamespace or (not p.prosecdef and has_function_privilege('authenticated',p.oid,'execute'))),
  p.oid::regprocedure::text || ' is not anonymous or service-only and has no privileged public entry point')
from pg_proc p where pronamespace in ('private'::regnamespace,'public'::regnamespace) and proname in
 ('training_access','training_mfa','training_photo','training_index','training_dataset','training_save',
 'training_valid','training_can_review','training_visible','training_polygon','training_object','training_consistent','training_author_code');
select ok(not has_function_privilege('authenticated','private.training_can_review(private.training_images)','execute'),
  'clients cannot provide their own workflow state');
select ok((select not public and allowed_mime_types=array['image/jpeg'] from storage.buckets where id='research-training'),
  'research bucket is private and JPEG only');
select ok(not private.training_polygon('[{"x":0,"y":0},{"x":1,"y":1},{"x":2,"y":2}]',10,10),'degenerate draft rejected');
select ok(not private.training_polygon('[{"x":0,"y":0},{"x":30,"y":30},{"x":0,"y":30},{"x":29,"y":0}]',30,30),'self intersection rejected');
select ok(not private.training_polygon('[{"x":0,"y":0},{"x":30,"y":30},{"x":0,"y":30},{"x":30,"y":30}]',30,30),'repeated point rejected');
select ok(not private.training_polygon('[{"x":0,"y":0},{"x":30,"y":30},{"x":0,"y":31}]',30,30),'out of bounds rejected');
select ok(not private.training_polygon('[{"x":0,"y":0,"other":true},{"x":30,"y":30},{"x":0,"y":30}]',30,30),'unexpected attributes rejected');
select ok(not private.training_polygon((select jsonb_agg(jsonb_build_object('x',i,'y',i*i))
  from generate_series(1,257) i),300,70000),'more than 256 points rejected');

insert into auth.users(id,email,aud,role) values
  ('11111111-1111-4111-8111-111111111111','team-a@example.invalid','authenticated','authenticated'),
  ('22222222-2222-4222-8222-222222222222','review-b@example.invalid','authenticated','authenticated'),
  ('33333333-3333-4333-8333-333333333333','no-role@example.invalid','authenticated','authenticated'),
  ('44444444-4444-4444-8444-444444444444','team-c@example.invalid','authenticated','authenticated');
insert into private.admin_users(user_id) values
  ('11111111-1111-4111-8111-111111111111'), ('44444444-4444-4444-8444-444444444444');
insert into private.training_reviewers(user_id) values
  ('22222222-2222-4222-8222-222222222222'), ('44444444-4444-4444-8444-444444444444');
insert into private.training_images(id,path,width,height,sha256,suggestion,captured_on) values
  ('I0001','I0001.jpg',600,400,repeat('a',64),'[{"x":20.25,"y":33},{"x":240,"y":80},{"x":125,"y":300}]','2021-04-01'),
  ('I0002','I0002.jpg',600,400,repeat('b',64),'[]',null),
  ('I0003','I0003.jpg',600,400,repeat('c',64),'[]',null);
select throws_ok($$insert into private.training_images(id,path,width,height,sha256)
  values ('I0004','../I0004.jpg',5,5,repeat('d',64))$$,'23514',null,'no arbitrary paths');
select throws_ok($$insert into private.training_images(id,path,width,height,sha256)
  values ('I0004','I0004.jpg',5,5,repeat('a',64))$$,'23505',null,'duplicate checksum refused');
select throws_ok($$insert into private.training_images(id,path,width,height,sha256)
  values ('I00001','I00001.jpg',5,5,repeat('d',64))$$,'23505',null,'leading zeros do not create a second image ID');
insert into storage.objects(bucket_id,name) values ('research-training','I0001.jpg'), ('research-training','orphan.jpg');
set local test.first = '{"points":[{"x":20.25,"y":33},{"x":240,"y":80},{"x":125,"y":300}],"patient":null,"lesion":null,"visit":null,"date":null,"split":null,"grade":null}';
set local test.second = '{"points":[{"x":42,"y":30},{"x":251,"y":70},{"x":126,"y":304}],"patient":"P0001","lesion":"L0001","visit":"V0001","date":"2021-04-01","split":"treino","grade":1}';
set local role anon;
select throws_ok($$select public.training_access()$$,'42501',null,'no anonymous gate');
select is((select count(*) from storage.objects where bucket_id='research-training'),0::bigint,'no anonymous media');
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated","aal":"aal2","user_metadata":{"admin":true}}';
select is(public.training_access(),false,'unlisted caller has no gate even with custom claims');
select is((select count(*) from public.training_index()),0::bigint,'ordinary account sees no queue');
select is(public.training_photo('I0001'),null::jsonb,'ordinary account sees no photo information');
select is(public.training_dataset(),'[]'::jsonb,'ordinary account sees no dataset');
select is((select count(*) from storage.objects where bucket_id='research-training'),0::bigint,'ordinary account sees no media');
select is(public.training_save('I0001',0,'review',current_setting('test.first')::jsonb,null),false,'ordinary account cannot submit');
select throws_ok($$insert into private.training_reviewers(user_id) values (auth.uid())$$,'42501',null,'no self enrollment');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('research-training','I0002.jpg')$$,'42501',null,'no upload by nonreviewers');

set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal1"}';
select is(public.training_access(),true,'MFA gate can discover staff account');
select is(public.training_photo('I0001'),null::jsonb,'no photo before MFA');
select is(public.training_dataset(),'[]'::jsonb,'no dataset before MFA');
select is((select count(*) from public.training_index()),0::bigint,'no queue before MFA');
select is((select count(*) from storage.objects where bucket_id='research-training'),0::bigint,'no media before MFA');
select is(public.training_save('I0001',0,'review',current_setting('test.first')::jsonb,null),false,'no write before MFA');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is(public.training_access(),true,'reviewer can reach the gate');
select is(public.admin_access(),false,'research enrollment grants no clinical access');
select is(public.training_photo('I0001'),null::jsonb,'blind reviewer cannot discover suggestion before first reading');
select is(public.training_save('I0001',0,'review',current_setting('test.first')::jsonb,null),false,'blind reviewer cannot do first reading');

set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}';
select is((select count(*) from public.training_index()),3::bigint,'staff see the research-only catalog');
select is((select count(*) from storage.objects where bucket_id='research-training'),1::bigint,'staff see linked objects only');
select throws_ok($$insert into storage.objects(bucket_id,name) values ('research-training','I0002.jpg')$$,'42501',null,'no arbitrary upload by staff');
select throws_ok($$update private.training_images set revision=10$$,'42501',null,'no direct overwrites by staff');
select throws_ok($$delete from private.training_history$$,'42501',null,'no direct erasure of audit events');
select is(public.training_photo('I0001')->'suggestion',current_setting('test.first')::jsonb->'points','suggestion available to first reviewer');
select is(public.training_photo('I0001')->'canReview','true'::jsonb,'staff can start first review');
select is(public.training_save('I0001',null,'review',current_setting('test.first')::jsonb,null),false,'revision required');
select is(public.training_save('I0001',0,'review',null,null),false,'annotation required');
select is(public.training_save('I0001',0,'review',current_setting('test.first')::jsonb || extra,null),false,
  'invalid review '|| kind) from (values
  ('patient','{"patient":"a name"}'::jsonb),('lesion','{"lesion":"L1"}'),('visit','{"visit":"V000A"}'),
  ('grade','{"grade":6}'),('grade type','{"grade":"3"}'),('grade precision','{"grade":2.5}'),
  ('date','{"date":"2020-02-31"}'),('future day','{"date":"9999-01-01"}'),('earliest day','{"date":"1800-01-01"}'),
  ('split','{"split":"train"}'),('free text','{"name":"someone"}'),('empty polygon','{"points":[]}'),
  ('coordinates','{"points":[{"x":0,"y":0},{"x":1,"y":10},{"x":33,"y":403}]}')
) as bad(kind,extra);
select is(public.training_save('I0001',0,'review',current_setting('test.first')::jsonb,null),true,'save contour with unknown metadata');
select is(public.training_save('I0001',0,'exclude',null,'other'),false,'concurrent stale action rejected');
select is(public.training_save('I0001',1,'review',current_setting('test.second')::jsonb,null),false,'one account cannot count twice');
select is(public.training_save('I0001',1,'approve',null,null),false,'cannot approve before reconciliation');
select is((select changed from public.training_index() where id='I0001'),false,'proposal accepted without change');
select is(public.training_dataset(),'[]'::jsonb,'single review excluded from export');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated","aal":"aal2"}';
select is(public.training_save('I0001',1,'review',current_setting('test.second')::jsonb,null),false,'administrator cannot perform blind reading even if listed twice');

set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal1"}';
select is(public.training_photo('I0001'),null::jsonb,'reviewer requires MFA');
select is(public.training_save('I0001',1,'review',current_setting('test.second')::jsonb,null),false,'blind review requires MFA');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is((select count(*) from public.training_index()),1::bigint,'reviewer only sees assigned queue phase');
select is((select count(*) from storage.objects where bucket_id='research-training'),1::bigint,'reviewer sees the linked object');
select ok((select not proposed and changed is null and reason is null from public.training_index() where id='I0001'),'blind queue hides previous results');
select ok(p->'suggestion'='[]' and p->'history'='[]' and p->'annotation'='null' and p->'reason'='null'
  and p->'canReview'='true' and p->'canApprove'='false','second assessment has no previous contour')
  from public.training_photo('I0001') p;
select is(public.training_save('I0001',1,'resolve',current_setting('test.second')::jsonb,null),false,'second reader must submit first');
select is(public.training_save('I0001',1,'review',current_setting('test.second')::jsonb,null),true,'independent second assessment saved');
select is(public.training_photo('I0001')->>'status','resolve','awaiting reconciliation');
select is(public.training_photo('I0001')->'history'->0->'annotation',current_setting('test.first')::jsonb,'first contour now available');
select is(public.training_save('I0001',2,'resolve',current_setting('test.first')::jsonb,null),false,'consensus requires metadata');
select is(public.training_save('I0001',2,'approve',null,null),false,'independent assessments are not a consensus');
reset role;
insert into private.training_reviewers(user_id) values ('33333333-3333-4333-8333-333333333333');
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated","aal":"aal2"}';
select is(public.training_access(),true,'another research-only reader is enrolled');
select is((select count(*) from public.training_index()),0::bigint,'assigned case hidden from a different reader');
select is((select count(*) from storage.objects where bucket_id='research-training'),0::bigint,'assigned photo hidden from a different reader');
select is(public.training_photo('I0001'),null::jsonb,'no access to another assignment');
select is(public.training_save('I0001',2,'exclude',null,'privacy'),false,'no withdrawal of another assignment');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is(public.training_save('I0001',2,'resolve',current_setting('test.second')::jsonb,null),true,'offer final version');
select is(public.training_save('I0001',3,'approve',null,null),false,'cannot approve own offer');
select is(public.training_save('I0001',3,'reopen',null,null),false,'only admin can reopen');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated","aal":"aal2"}';
select is(public.training_save('I0001',3,'approve',null,null),false,'third party cannot approve');
select is(public.training_save('I0001',3,'resolve',current_setting('test.second')::jsonb,null),false,'third party cannot reconcile');
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}';
select is(public.training_dataset(),'[]'::jsonb,'unapproved proposal cannot enter training');
select is(public.training_photo('I0001')->'canApprove','true'::jsonb,'original distinct reviewer can approve');
select is(public.training_save('I0001',3,'approve',current_setting('test.first')::jsonb,null),false,'cannot mutate offer on approval');
select is(public.training_save('I0001',3,'approve',null,null),true,'second signature on final contour');
select is(public.training_save('I0001',4,'exclude',null,'quality'),false,'approved contour requires an explicit reopening');
select ok((select reviewed and mine and changed and revision=4 and status='approved' from public.training_index() where id='I0001'),'index reflects corrected contour and latest actor');
select ok(jsonb_array_length(p)=1 and p->0->>'id'='I0001' and p->0->>'revision'='4'
  and p->0->'annotation'=current_setting('test.second')::jsonb and p->0->'first'=current_setting('test.first')::jsonb->'points'
  and p->0->'second'=current_setting('test.second')::jsonb->'points' and p->0->'reviewers'='["R01","R02"]'
  and p->0->'suggestion'=p->0->'first','export includes separate readings, suggestion, pseudonyms and version')
  from public.training_dataset() p;
select ok((public.training_photo('I0001')::text not like '%11111111-1111-%'),'UUID never exposed in history');
select is(public.training_save('I0002',0,'review',current_setting('test.first')::jsonb,null),true,'review on a manual contour');
select is((select changed from public.training_index() where id='I0002'),null::boolean,'no proposal has no changed indicator');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is(public.training_dataset(),'[]'::jsonb,'reviewer cannot export an approved dataset');
select is(public.training_save('I0002',1,'review',current_setting('test.second')::jsonb,null),true,'another angle independently reviewed');
select is(public.training_save('I0002',2,'resolve',current_setting('test.second')::jsonb||patch,null),false,
  'cannot break '||kind) from (values
  ('patient split','{"patient":"P00001","split":"teste"}'::jsonb),
  ('lesion ownership','{"patient":"P0002","lesion":"L00001","visit":"V0002"}'),
  ('visit date','{"visit":"V00001","date":"2021-04-02"}'),
  ('visit lesion','{"lesion":"L0002"}')
) as bad(kind,patch);
select is(public.training_save('I0002',2,'resolve',current_setting('test.second')::jsonb||'{"grade":null}',null),true,'unknown grade does not block valid contour');
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}';
select is(public.training_save('I0002',3,'resolve',current_setting('test.second')::jsonb||'{"grade":0}',null),true,'new offer supersedes old one');
select is(public.training_save('I0002',4,'approve',null,null),false,'counteroffer requires other reader');
select is(public.training_save('I0003',0,'exclude',null,null),false,'missing exclusion code rejected');
select is(public.training_save('I0003',0,'exclude',null,'text'),false,'free text exclusion rejected');
select is(public.training_save('I0003',0,'exclude',null,'privacy'),true,'withdraw photo for privacy');
select is(public.training_photo('I0003')->>'reason','privacy','admin can review exclusion');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is(public.training_photo('I0003'),null::jsonb,'excluded photo hidden');
select is(public.training_save('I0002',4,'approve',null,null),true,'second reviewer agrees with changes');
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}';
select is(jsonb_array_length(public.training_dataset()),2,'both double-approved angles included');
select is(public.training_save('I0001',4,'reopen',null,null),true,'withdraw approval and start a new cycle');
select is(jsonb_array_length(public.training_dataset()),1,'reopened contour removed from new datasets');
select is(jsonb_array_length(public.training_photo('I0001')->'history'),5,'history retained across reopening');
select is(public.training_save('I0001',5,'review',current_setting('test.first')::jsonb,null),true,'fresh review starts new cycle');
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aal":"aal2"}';
select is(public.training_photo('I0001')->'history','[]'::jsonb,'earlier cycle not revealed to blind reader');
reset role;
delete from private.training_reviewers where user_id='22222222-2222-4222-8222-222222222222';
set local role authenticated;
select is(public.training_access(),false,'revocation applies to existing session');
select is(public.training_photo('I0001'),null::jsonb,'revoked reader cannot see data');
select is(public.training_save('I0001',6,'review',current_setting('test.second')::jsonb,null),false,'revoked reader cannot write');
select is((select count(*) from storage.objects where bucket_id='research-training'),0::bigint,'revoked reader loses media access');
select * from finish();
rollback;
