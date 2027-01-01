-- LOCAL ONLY (never on Supabase). Run after stub + migrations + seed, on a throwaway DB,
-- after the accounts below have been provisioned by the block at the top.
\set ON_ERROR_STOP on
select bootstrap_dept_admin('head@test.dz','Dept','Head','40000000-0000-0000-0000-000000000001') \g /dev/null
create or replace function public.t_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub','a0000000-0000-0000-0000-00000000000'||n)::text, false) $$;
create or replace function public.t_denied(stmt text) returns void language plpgsql as $$
declare c int;
begin
  begin execute stmt; get diagnostics c = row_count;
  exception when others then raise notice 'PASS blocked: %', stmt; return; end;
  if c = 0 then raise notice 'PASS no rows: %', stmt; return; end if;
  raise exception 'SECURITY FAIL: %', stmt;
end $$;
grant execute on function public.t_as(int), public.t_denied(text) to authenticated, anon;

set role authenticated;
select t_as(1) \g /dev/null
select admin_provision_user('teacher@test.dz','T','One','teacher','40000000-0000-0000-0000-000000000001') \g /dev/null
select admin_provision_user('s1@test.dz','S','One','student','40000000-0000-0000-0000-000000000001','M1','50000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001') \g /dev/null
select admin_provision_user('s2@test.dz','S','Two','student','40000000-0000-0000-0000-000000000001','M2','50000000-0000-0000-0000-000000000001') \g /dev/null

-- student 1
select t_as(3) \g /dev/null
select t_denied($$select * from profiles where email = 's2@test.dz'$$);
select t_denied($$select * from students where student_number = 'M2'$$);
select t_denied($$insert into user_roles(user_id,university_id,role) values (auth.uid(),'10000000-0000-0000-0000-000000000001','platform_admin')$$);
select t_denied($$update profiles set status = 'disabled' where id = auth.uid()$$);
select t_denied($$update students set group_id = null$$);
select t_denied($$select admin_provision_user('stranger@test.dz','x','y','teacher','40000000-0000-0000-0000-000000000001')$$);
select t_denied($$select bootstrap_dept_admin('s1@test.dz','x','y','40000000-0000-0000-0000-000000000001')$$);
select t_denied($$select * from audit_logs$$);
-- account without a profile sees nothing
select t_as(5) \g /dev/null
select t_denied($$select * from universities$$);
select t_denied($$select * from modules$$);
-- anonymous visitor
reset role; set role anon;
select t_denied($$select * from profiles$$);
select t_denied($$select has_role('dept_admin','10000000-0000-0000-0000-000000000001')$$);
-- platform features
select t_as(3) \g /dev/null
select t_denied($$select * from requests$$);
select t_denied($$select * from exams$$);
select t_denied($$select * from session_checkins$$);
select t_denied($$select checkin_code(gen_random_uuid())$$);
select t_denied($$select open_checkin(gen_random_uuid())$$);
select t_denied($$select check_in('AAAAAA')$$);
select t_denied($$insert into messages(recipient_id,body) values ('a0000000-0000-0000-0000-000000000004','hi')$$);
select t_denied($$insert into announcements(department_id,title,body) values ('40000000-0000-0000-0000-000000000001','x','y')$$);
select t_denied($$insert into events(department_id,title,starts_on) values ('40000000-0000-0000-0000-000000000001','x','2027-01-01')$$);
select t_denied($$update modules set syllabus='x'$$);
select t_denied($$select admin_set_status('a0000000-0000-0000-0000-000000000002','disabled')$$);
reset role; set role anon;
select submit_request('contact','Visitor','v@x.dz') \g /dev/null
select t_denied($$select * from requests$$);
select t_denied($$insert into requests(kind,name,email) values ('contact','a','b@c.d')$$);
select t_denied($$select * from messages$$);
select t_denied($$select * from contacts()$$);
reset role;
\echo ALL SECURITY TESTS PASSED
