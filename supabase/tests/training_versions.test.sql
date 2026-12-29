begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select ok(not has_table_privilege('authenticated','private.training_runs','SELECT, INSERT, UPDATE, DELETE'),'records private');
select ok(not has_table_privilege('anon','private.training_choices','SELECT, INSERT, UPDATE, DELETE'),'activations private');
select ok(not has_function_privilege('anon','public.training_versions()','execute'),'anonymous cannot list models');
select ok(not has_function_privilege('authenticated','private.training_snapshot()','execute'),'no access to underlying approval state');
insert into auth.users(id,email,aud,role) values
  ('11111111-1111-4111-8111-111111111111','test-admin@example.invalid','authenticated','authenticated'),
  ('22222222-2222-4222-8222-222222222222','test-reviewer@example.invalid','authenticated','authenticated');
insert into private.admin_users(user_id) values ('11111111-1111-4111-8111-111111111111');
insert into private.training_reviewers(user_id) values ('22222222-2222-4222-8222-222222222222');
insert into private.training_images(id,path,width,height,sha256,revision,annotation,status,first_id,second_id)
select 'I000'||i,'I000'||i||'.jpg',600,400,repeat(i::text,64),4,
 jsonb_build_object('patient','P000'||i,'split',s),
 'approved','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'
from (values (1,'treino'),(2,'validacao'),(3,'teste')) g(i,s);
set local test.model='{"version":1,"threshold":0.55,"weights":[0,1,2,3,4,5,6,7,8,9,10,11]}';
set local test.metrics='{"trainCount":1,"validationCount":1,"testCount":1,"dice":0.6,"iou":0.46,"agreement":0.5,"coverage":1,"baselineDice":0.52,"testDice":null}';
set local test.revisions='{"I0001":4,"I0002":4,"I0003":4}';
create function pg_temp.save_run(m jsonb default '{}',n jsonb default '{}',r jsonb default '{}')
returns boolean language sql as $$
 select public.training_register(current_setting('test.model')::jsonb||m,
   current_setting('test.metrics')::jsonb||n,current_setting('test.revisions')::jsonb||r)
$$;
set local role authenticated;
set local request.jwt.claims='{"sub":"22222222-2222-4222-8222-222222222222","aal":"aal2","role":"authenticated"}';
select is(pg_temp.save_run(),false,'reviewer cannot train');
select is(public.training_activate(0),false,'reviewer cannot switch model');
set local request.jwt.claims='{"sub":"11111111-1111-4111-8111-111111111111","aal":"aal1","role":"authenticated"}';
select is(pg_temp.save_run(),false,'MFA required');
set local request.jwt.claims='{"sub":"11111111-1111-4111-8111-111111111111","aal":"aal2","role":"authenticated"}';
select is(pg_temp.save_run('{"weights":[2]}'),false,'incomplete weights');
select is(pg_temp.save_run('{"threshold":0.41}'),false,'unexpected threshold');
select is(pg_temp.save_run('{}','{"dice":null}'),false,'missing score');
select is(pg_temp.save_run('{}','{"trainCount":2}'),false,'incorrect split count');
select is(pg_temp.save_run('{}','{}','{"I0001":3}'),false,'stale revision');
select is(pg_temp.save_run('{}','{"testDice":0.5}'),false,'test requires frozen version');
select ok(pg_temp.save_run(),'valid run');
select is(pg_temp.save_run(),false,'duplicate');
select ok((public.training_versions()->0->>'allowTest')::boolean,'test now allowed');
select is(public.training_activate(50),false,'unknown ID');
select ok(public.training_activate(1),'activate');
select ok((public.training_versions()->0->>'active')::boolean,'active model');
select ok(public.training_activate(0),'restore');
select is((public.training_versions()->0->>'active')::boolean,false,'back to baseline');
select is(pg_temp.save_run('{"threshold":0.5}','{"testDice":0.5}'),false,'weights must match');
select ok(pg_temp.save_run('{}','{"testDice":0.5}'),'register blind evaluation');
select is(pg_temp.save_run('{}','{"testDice":0.5}'),false,'no second evaluation');
select is((public.training_versions()->0->>'allowTest')::boolean,false,'test locked');
select ok(public.training_activate(2),'activate tested version');
reset role;
update private.training_images set revision=5 where id='I0002';
set local role authenticated;
select is(public.training_activate(1),false,'old version invalid after reopening');
select is((public.training_versions()->0->>'active')::boolean,false,'old active version immediately suspended');
select ok(pg_temp.save_run('{}','{}','{"I0002":5}'),'new reviews enable new training');
select is((public.training_versions()->0->>'allowTest')::boolean,false,'reserved cohort already used');
reset role;
update private.training_images set annotation=jsonb_set(annotation,'{split}',to_jsonb(case id when 'I0002' then 'teste' else 'validacao' end)) where id in ('I0002','I0003');
set local role authenticated;
select is(pg_temp.save_run('{"threshold":0.5}','{}','{"I0002":5}'),false,'cohort is frozen');
set local request.jwt.claims='{"sub":"22222222-2222-4222-8222-222222222222","aal":"aal2","role":"authenticated"}';
select is(public.training_versions(),'[]'::jsonb,'reviewer cannot read weights');
select * from finish();
rollback;
