-- Helper functions are SECURITY DEFINER to avoid recursive RLS. All of them
-- require an ACTIVE profile, so suspending an account cuts all access.
create function public.my_university() returns uuid language sql stable security definer set search_path = public as $$
  select university_id from profiles where id = auth.uid() and status = 'active' $$;
create function public.has_role(_role app_role, _university uuid, _department uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles r join profiles p on p.id = r.user_id
    where r.user_id = auth.uid() and p.status = 'active' and r.role = _role
      and r.university_id = _university
      and (_department is null or r.department_id = _department)) $$;
create function public.admins_department(_dept uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from departments d where d.id = _dept
    and (has_role('platform_admin', d.university_id) or has_role('dept_admin', d.university_id, d.id))) $$;
create function public.admins_specialty(_spec uuid) returns boolean language sql stable security definer set search_path = public as $$
  select admins_department((select department_id from specialties where id = _spec)) $$;
create function public.my_student_id() returns uuid language sql stable security definer set search_path = public as $$
  select s.id from students s join profiles p on p.id = s.profile_id where p.id = auth.uid() and p.status = 'active' $$;
create function public.my_teacher_id() returns uuid language sql stable security definer set search_path = public as $$
  select t.id from teachers t join profiles p on p.id = t.profile_id where p.id = auth.uid() and p.status = 'active' $$;
create function public.teaches_assignment(_a uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from module_assignments where id = _a and teacher_id = my_teacher_id()) $$;
create function public.admins_assignment(_a uuid) returns boolean language sql stable security definer set search_path = public as $$
  select admins_specialty((select specialty_id from module_assignments where id = _a)) $$;
create function public.studies_assignment(_a uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from module_assignments a join students s on s.group_id = a.group_id
    where a.id = _a and s.id = my_student_id()) $$;
create function public.can_see_profile(_p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select _p = auth.uid() and my_university() is not null
  -- admin: students and teachers of the department, plus anyone in it with a role
  or exists (select 1 from students s where s.profile_id = _p and admins_specialty(s.specialty_id))
  or exists (select 1 from teachers t where t.profile_id = _p and admins_department(t.department_id))
  -- teacher: students of assigned groups
  or exists (select 1 from students s join module_assignments a on a.group_id = s.group_id
             where s.profile_id = _p and a.teacher_id = my_teacher_id())
  -- student: own teachers
  or exists (select 1 from teachers t join module_assignments a on a.teacher_id = t.id
             join students s on s.group_id = a.group_id
             where t.profile_id = _p and s.id = my_student_id()) $$;

-- Integrity: a record must belong to the group that the session/evaluation is for.
create function public.check_attendance() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from sessions x join module_assignments a on a.id = x.assignment_id
      join students s on s.group_id = a.group_id where x.id = new.session_id and s.id = new.student_id) then
    raise exception 'student is not in the group of this session';
  end if;
  return new;
end $$;
create trigger attendance_check before insert or update on public.attendance for each row execute function public.check_attendance();
create function public.check_grade() returns trigger language plpgsql security definer set search_path = public as $$
declare m numeric;
begin
  select e.max_score into m from evaluations e join module_assignments a on a.id = e.assignment_id
    join students s on s.group_id = a.group_id where e.id = new.evaluation_id and s.id = new.student_id;
  if m is null then raise exception 'student is not in the group of this evaluation'; end if;
  if new.score > m then raise exception 'score exceeds maximum %', m; end if;
  return new;
end $$;
create trigger grade_check before insert or update on public.grades for each row execute function public.check_grade();

create function public.audit() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); u uuid;
begin
  select university_id into u from students where id = (r->>'student_id')::uuid;
  if u is not null then
    insert into audit_logs(university_id, actor_id, action, entity, data) values (u, auth.uid(), tg_op, tg_table_name, r);
  end if;
  return null;
end $$;
create trigger grades_audit after insert or update or delete on public.grades for each row execute function public.audit();
create trigger attendance_audit after insert or update or delete on public.attendance for each row execute function public.audit();
create function public.touch() returns trigger language plpgsql set search_path = public as $$ begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch();

-- Account provisioning (no browser ever holds a service-role key).
create function public.admin_provision_user(
  p_email text, p_first text, p_last text, p_role app_role, p_department uuid,
  p_student_number text default null, p_specialty uuid default null, p_group uuid default null,
  p_year int default null, p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid; uni uuid;
begin
  if not admins_department(p_department) then raise exception 'not allowed'; end if;
  if p_role not in ('student','teacher') then raise exception 'only students and teachers can be added here'; end if;
  select university_id into uni from departments where id = p_department;
  select id into uid from auth.users where lower(email) = lower(btrim(p_email));
  if uid is null then raise exception 'no login account with this email; create it in Supabase Authentication first'; end if;
  if exists (select 1 from profiles where id = uid) then raise exception 'this account is already registered'; end if;
  insert into profiles(id, university_id, first_name, last_name, email) values (uid, uni, btrim(p_first), btrim(p_last), lower(btrim(p_email)));
  insert into user_roles(user_id, university_id, department_id, role) values (uid, uni, p_department, p_role);
  if p_role = 'student' then
    if not exists (select 1 from specialties where id = p_specialty and department_id = p_department) then
      raise exception 'specialty is not in this department'; end if;
    insert into students(university_id, profile_id, student_number, specialty_id, group_id, enrollment_year)
      values (uni, uid, btrim(p_student_number), p_specialty, p_group, p_year);
  else
    insert into teachers(university_id, profile_id, department_id, title) values (uni, uid, p_department, p_title);
  end if;
  return uid;
end $$;

create function public.admin_set_status(p_profile uuid, p_status account_status) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_profile = auth.uid() or exists (select 1 from user_roles where user_id = p_profile and role in ('dept_admin','platform_admin'))
     or not (exists (select 1 from students s where s.profile_id = p_profile and admins_specialty(s.specialty_id))
          or exists (select 1 from teachers t where t.profile_id = p_profile and admins_department(t.department_id))) then
    raise exception 'not allowed';
  end if;
  update profiles set status = p_status where id = p_profile;
end $$;

-- Run ONLY from the Supabase SQL editor to create the first department head.
create function public.bootstrap_dept_admin(p_email text, p_first text, p_last text, p_department uuid)
returns uuid language plpgsql set search_path = public as $$
declare uid uuid; uni uuid;
begin
  select id into uid from auth.users where lower(email) = lower(p_email);
  select university_id into uni from departments where id = p_department;
  if uid is null or uni is null then raise exception 'unknown email or department'; end if;
  insert into profiles(id, university_id, first_name, last_name, email) values (uid, uni, p_first, p_last, lower(p_email))
    on conflict (id) do nothing;
  insert into user_roles(user_id, university_id, department_id, role) values (uid, uni, p_department, 'dept_admin')
    on conflict do nothing;
  return uid;
end $$;

-- Deny by default, then grant only what the app needs.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_dept_admin(text,text,text,uuid) from authenticated;
grant update (phone, locale) on public.profiles to authenticated;
grant insert, update, delete on public.specialties, public.groups, public.modules, public.module_assignments,
  public.sessions, public.attendance, public.evaluations, public.grades to authenticated;
grant update (group_id, status) on public.students to authenticated;

create policy read on public.universities for select to authenticated using (id = my_university());
create policy read on public.academic_years for select to authenticated using (university_id = my_university());
create policy read on public.semesters for select to authenticated using (university_id = my_university());
create policy read on public.departments for select to authenticated using (university_id = my_university());
create policy read on public.specialties for select to authenticated using (university_id = my_university());
create policy write on public.specialties for all to authenticated
  using (admins_department(department_id)) with check (admins_department(department_id));
create policy read on public.groups for select to authenticated using (university_id = my_university());
create policy write on public.groups for all to authenticated
  using (admins_specialty(specialty_id)) with check (admins_specialty(specialty_id));
create policy read on public.modules for select to authenticated using (university_id = my_university());
create policy write on public.modules for all to authenticated
  using (admins_specialty(specialty_id)) with check (admins_specialty(specialty_id));
create policy read on public.module_assignments for select to authenticated
  using (teacher_id = my_teacher_id() or admins_specialty(specialty_id) or studies_assignment(id));
create policy write on public.module_assignments for all to authenticated
  using (admins_specialty(specialty_id)) with check (admins_specialty(specialty_id));

create policy read on public.profiles for select to authenticated using (can_see_profile(id));
create policy own on public.profiles for update to authenticated
  using (id = auth.uid() and status = 'active') with check (id = auth.uid());
create policy read on public.user_roles for select to authenticated
  using ((user_id = auth.uid() and my_university() is not null) or admins_department(department_id));
create policy read on public.students for select to authenticated using (
  id = my_student_id() or admins_specialty(specialty_id)
  or exists (select 1 from module_assignments a where a.group_id = students.group_id and a.teacher_id = my_teacher_id()));
create policy write on public.students for update to authenticated
  using (admins_specialty(specialty_id)) with check (admins_specialty(specialty_id));
create policy read on public.teachers for select to authenticated using (
  id = my_teacher_id() or admins_department(department_id)
  or exists (select 1 from module_assignments a where a.teacher_id = teachers.id and studies_assignment(a.id)));

create policy read on public.sessions for select to authenticated
  using (teaches_assignment(assignment_id) or admins_assignment(assignment_id) or studies_assignment(assignment_id));
create policy write on public.sessions for all to authenticated
  using (teaches_assignment(assignment_id)) with check (teaches_assignment(assignment_id));
create policy read on public.evaluations for select to authenticated using (
  teaches_assignment(assignment_id) or admins_assignment(assignment_id) or (published and studies_assignment(assignment_id)));
create policy write on public.evaluations for all to authenticated
  using (teaches_assignment(assignment_id)) with check (teaches_assignment(assignment_id));

-- security definer lookups keep policies simple
create function public.session_assignment(_s uuid) returns uuid language sql stable security definer set search_path = public as $$
  select assignment_id from sessions where id = _s $$;
create function public.evaluation_assignment(_e uuid) returns uuid language sql stable security definer set search_path = public as $$
  select assignment_id from evaluations where id = _e $$;
create function public.evaluation_published(_e uuid) returns boolean language sql stable security definer set search_path = public as $$
  select published from evaluations where id = _e $$;
revoke execute on function public.session_assignment(uuid), public.evaluation_assignment(uuid), public.evaluation_published(uuid) from public, anon;
grant execute on function public.session_assignment(uuid), public.evaluation_assignment(uuid), public.evaluation_published(uuid) to authenticated;

create policy read on public.attendance for select to authenticated using (
  student_id = my_student_id() or teaches_assignment(session_assignment(session_id)) or admins_assignment(session_assignment(session_id)));
create policy write on public.attendance for all to authenticated
  using (teaches_assignment(session_assignment(session_id))) with check (teaches_assignment(session_assignment(session_id)));
create policy read on public.grades for select to authenticated using (
  (student_id = my_student_id() and evaluation_published(evaluation_id))
  or teaches_assignment(evaluation_assignment(evaluation_id)) or admins_assignment(evaluation_assignment(evaluation_id)));
create policy write on public.grades for all to authenticated
  using (teaches_assignment(evaluation_assignment(evaluation_id))) with check (teaches_assignment(evaluation_assignment(evaluation_id)));
create policy read on public.audit_logs for select to authenticated using (has_role('platform_admin', university_id));
