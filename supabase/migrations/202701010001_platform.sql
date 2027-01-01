-- Remaining platform features. Same rules: RLS everywhere, nothing for anon except submit_request().
alter table public.profiles add column avatar text check (length(avatar) < 200000);
alter table public.modules add column exam_weight numeric(3,2) not null default 0.60 check (exam_weight between 0 and 1),
  add column syllabus text check (length(syllabus) < 20000);
alter table public.sessions add column kind text not null default 'cours' check (kind in ('cours','td','tp'));

create table public.session_checkins (
  session_id uuid primary key references public.sessions on delete cascade,
  secret text not null default gen_random_uuid()::text,
  expires_at timestamptz not null,
  lat double precision, lng double precision, radius_m int check (radius_m between 20 and 5000)
);
create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.module_assignments on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  starts time not null, ends time not null, room text,
  check (ends > starts)
);
create table public.events (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments on delete cascade,
  title text not null check (btrim(title) <> '' and length(title) <= 200),
  starts_on date not null, ends_on date
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments on delete cascade,
  group_id uuid references public.groups on delete cascade,
  audience text not null default 'all' check (audience in ('all','students','teachers')),
  author_id uuid not null default auth.uid(),
  title text not null check (btrim(title) <> '' and length(title) <= 200),
  body text not null check (length(body) <= 4000),
  created_at timestamptz not null default now()
);
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null default auth.uid() references public.profiles on delete cascade,
  recipient_id uuid not null references public.profiles on delete cascade,
  body text not null check (btrim(body) <> '' and length(body) <= 4000),
  created_at timestamptz not null default now(), read_at timestamptz
);
create table public.justifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students on delete cascade,
  session_id uuid not null references public.sessions on delete cascade,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 2000),
  attachment text check (length(attachment) < 700000 and attachment ~ '^data:(image/(png|jpeg)|application/pdf);base64,'),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  unique (student_id, session_id)
);
create table public.exams (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.module_assignments on delete cascade,
  title text not null check (btrim(title) <> ''),
  duration_min int not null default 90 check (duration_min between 5 and 600),
  instructions text, created_at timestamptz not null default now()
);
create table public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams on delete cascade,
  kind text not null check (kind in ('mcq','open','true_false')),
  prompt text not null check (btrim(prompt) <> ''), options text, answer text,
  points numeric(5,2) not null default 1 check (points > 0),
  created_at timestamptz not null default now()
);
create table public.requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('contact','access','subscription','waitlist','support')),
  name text not null, email text not null, organisation text, message text,
  status text not null default 'new' check (status in ('new','handled')),
  note text, created_at timestamptz not null default now()
);
create index on public.messages (recipient_id, created_at);
create index on public.messages (sender_id, created_at);
create index on public.schedules (assignment_id);
create index on public.justifications (session_id);

create function public.submit_request(p_kind text, p_name text, p_email text, p_organisation text default null, p_message text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(btrim(coalesce(p_name,''))) not between 2 and 120 or p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 200
     or length(coalesce(p_message,'')) > 4000 or length(coalesce(p_organisation,'')) > 200 then raise exception 'invalid request'; end if;
  if (select count(*) from requests where lower(email) = lower(p_email) and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from requests where created_at > now() - interval '1 hour') >= 60 then raise exception 'too many requests, try later'; end if;
  insert into requests(kind, name, email, organisation, message) values (p_kind, btrim(p_name), lower(p_email), p_organisation, p_message);
end $$;

-- People the signed-in user may message (names only).
create function public.contacts() returns table(id uuid, first_name text, last_name text, role app_role)
language sql stable security definer set search_path = public as $$
  select distinct on (p.id) p.id, p.first_name, p.last_name, r.role
  from profiles p join user_roles r on r.user_id = p.id
  where p.id <> auth.uid() and p.status = 'active' and p.university_id = my_university()
    and (can_see_profile(p.id)
      or (r.role = 'dept_admin' and r.department_id in (select department_id from user_roles where user_id = auth.uid()
            union select sp.department_id from students s join specialties sp on sp.id = s.specialty_id where s.profile_id = auth.uid()))
      or exists (select 1 from user_roles m where m.user_id = auth.uid() and m.role in ('dept_admin','platform_admin')))
  order by p.id, r.role desc $$;
create function public.can_message(_to uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from contacts() c where c.id = _to) $$;

create function public.check_schedule() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from schedules s join module_assignments a on a.id = s.assignment_id
      join module_assignments n on n.id = new.assignment_id
      join modules am on am.id = a.module_id join modules nm on nm.id = n.module_id
    where s.id <> new.id and s.weekday = new.weekday and s.starts < new.ends and new.starts < s.ends
      and am.semester_id = nm.semester_id
      and (a.teacher_id = n.teacher_id or a.group_id = n.group_id or (btrim(coalesce(new.room,'')) <> '' and lower(s.room) = lower(new.room)))) then
    raise exception 'timetable conflict: the teacher, group or room is already booked';
  end if;
  return new;
end $$;
create trigger schedule_check before insert or update on public.schedules for each row execute function public.check_schedule();

-- QR / code attendance. The code changes every 60 s; the secret never leaves the database.
create function public.code_for(_secret text, _step bigint) returns text language sql immutable set search_path = public as $$
  select upper(substr(md5(_secret || _step::text), 1, 6)) $$;
create function public.open_checkin(p_session uuid, p_minutes int default 10, p_lat double precision default null,
  p_lng double precision default null, p_radius int default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(teaches_assignment(session_assignment(p_session)), false) then raise exception 'not allowed'; end if;
  insert into session_checkins(session_id, expires_at, lat, lng, radius_m)
    values (p_session, now() + make_interval(mins => least(greatest(p_minutes, 0), 180)), p_lat, p_lng, p_radius)
  on conflict (session_id) do update set expires_at = excluded.expires_at, lat = excluded.lat, lng = excluded.lng, radius_m = excluded.radius_m;
end $$;
create function public.checkin_code(p_session uuid) returns text language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(teaches_assignment(session_assignment(p_session)), false) then raise exception 'not allowed'; end if;
  return (select code_for(secret, floor(extract(epoch from now())/60)::bigint) from session_checkins where session_id = p_session and expires_at > now());
end $$;
create function public.check_in(p_code text, p_lat double precision default null, p_lng double precision default null)
returns text language plpgsql security definer set search_path = public as $$
declare c record; sid uuid := my_student_id(); step bigint := floor(extract(epoch from now())/60)::bigint; d double precision;
begin
  if sid is null then raise exception 'students only'; end if;
  for c in select k.*, m.name as module from session_checkins k join sessions x on x.id = k.session_id
      join module_assignments a on a.id = x.assignment_id join modules m on m.id = a.module_id
      join students s on s.group_id = a.group_id where s.id = sid and k.expires_at > now() loop
    if upper(btrim(p_code)) in (code_for(c.secret, step), code_for(c.secret, step - 1)) then
      if c.radius_m is not null then
        if p_lat is null or p_lng is null then raise exception 'location is required for this session'; end if;
        d := 12742000 * asin(sqrt(power(sin(radians(p_lat - c.lat)/2),2) + cos(radians(c.lat))*cos(radians(p_lat))*power(sin(radians(p_lng - c.lng)/2),2)));
        if d > c.radius_m then raise exception 'you are too far from the classroom'; end if;
      end if;
      insert into attendance(session_id, student_id, status) values (c.session_id, sid, 'present')
        on conflict (session_id, student_id) do nothing;
      return c.module;
    end if;
  end loop;
  raise exception 'wrong or expired code';
end $$;

create function public.review_justification(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path = public as $$
declare j justifications; a uuid;
begin
  select * into j from justifications where id = p_id;
  a := session_assignment(j.session_id);
  if j.id is null or not coalesce(teaches_assignment(a) or admins_assignment(a), false) then raise exception 'not allowed'; end if;
  update justifications set status = case when p_approve then 'approved' else 'rejected' end where id = p_id;
  update attendance set status = case when p_approve then 'excused'::attendance_status else 'absent' end
    where session_id = j.session_id and student_id = j.student_id;
end $$;

create function public.admin_can_manage(p_profile uuid) returns boolean language sql stable security definer set search_path = public as $$
  select p_profile <> auth.uid() and not exists (select 1 from user_roles where user_id = p_profile and role in ('dept_admin','platform_admin'))
   and (exists (select 1 from students s where s.profile_id = p_profile and admins_specialty(s.specialty_id))
     or exists (select 1 from teachers t where t.profile_id = p_profile and admins_department(t.department_id))) $$;

create function public.audit_change() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); u uuid := my_university();
begin
  if u is not null then
    insert into audit_logs(university_id, actor_id, action, entity, data) values (u, auth.uid(), tg_op, tg_table_name, r - 'avatar' - 'attachment');
  end if;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['modules','groups','specialties','module_assignments','evaluations','students','user_roles','schedules','announcements','justifications','events'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_change()', t||'_log', t);
  end loop;
end $$;
create trigger profiles_log after update of status on public.profiles for each row execute function public.audit_change();

do $$ declare t text; begin
  foreach t in array array['session_checkins','schedules','events','announcements','messages','justifications','exams','exam_questions','requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_dept_admin(text,text,text,uuid), public.code_for(text,bigint) from authenticated;
grant execute on function public.submit_request(text,text,text,text,text) to anon;

grant update (avatar) on public.profiles to authenticated;
grant insert, update, delete on public.schedules, public.events, public.announcements, public.exams, public.exam_questions to authenticated;
grant insert, delete on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;
grant insert on public.justifications to authenticated;
grant update (status, note) on public.requests to authenticated;
grant delete on public.sessions to authenticated;
grant insert, update, delete on public.academic_years, public.semesters, public.departments to authenticated;

create policy manage on public.departments for all to authenticated
  using (has_role('platform_admin', university_id)) with check (has_role('platform_admin', university_id));
create policy manage on public.academic_years for all to authenticated
  using (has_role('platform_admin', university_id)) with check (has_role('platform_admin', university_id));
create policy manage on public.semesters for all to authenticated
  using (has_role('platform_admin', university_id)) with check (has_role('platform_admin', university_id));
create policy read on public.schedules for select to authenticated
  using (teaches_assignment(assignment_id) or admins_assignment(assignment_id) or studies_assignment(assignment_id));
create policy write on public.schedules for all to authenticated
  using (admins_assignment(assignment_id)) with check (admins_assignment(assignment_id));
create policy read on public.events for select to authenticated
  using (exists (select 1 from departments d where d.id = department_id and d.university_id = my_university()));
create policy write on public.events for all to authenticated
  using (admins_department(department_id)) with check (admins_department(department_id));

create function public.sees_announcement(_dept uuid, _group uuid, _audience text, _author uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select _author = auth.uid() or admins_department(_dept)
    or (_audience in ('all','students') and exists (select 1 from students s join specialties sp on sp.id = s.specialty_id
          where s.id = my_student_id() and sp.department_id = _dept and (_group is null or s.group_id = _group)))
    or (_audience in ('all','teachers') and exists (select 1 from teachers t where t.id = my_teacher_id() and t.department_id = _dept and _group is null)) $$;
create function public.teaches_group(_group uuid, _dept uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from module_assignments a join specialties s on s.id = a.specialty_id
    where a.group_id = _group and a.teacher_id = my_teacher_id() and s.department_id = _dept) $$;
revoke execute on function public.sees_announcement(uuid,uuid,text,uuid), public.teaches_group(uuid,uuid) from public, anon;
grant execute on function public.sees_announcement(uuid,uuid,text,uuid), public.teaches_group(uuid,uuid) to authenticated;
create policy read on public.announcements for select to authenticated using (sees_announcement(department_id, group_id, audience, author_id));
create policy post on public.announcements for insert to authenticated with check (author_id = auth.uid()
  and ((admins_department(department_id) and (group_id is null or exists (select 1 from groups g join specialties s on s.id = g.specialty_id
        where g.id = group_id and s.department_id = announcements.department_id)))
    or (group_id is not null and audience = 'students' and teaches_group(group_id, department_id))));
create policy remove on public.announcements for delete to authenticated
  using ((author_id = auth.uid() and my_university() is not null) or admins_department(department_id));

create policy read on public.messages for select to authenticated using (my_university() is not null and auth.uid() in (sender_id, recipient_id));
create policy send on public.messages for insert to authenticated with check (sender_id = auth.uid() and read_at is null and can_message(recipient_id));
create policy seen on public.messages for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
create policy remove on public.messages for delete to authenticated using (sender_id = auth.uid() and my_university() is not null);

create policy read on public.justifications for select to authenticated using (student_id = my_student_id()
  or teaches_assignment(session_assignment(session_id)) or admins_assignment(session_assignment(session_id)));
create policy submit on public.justifications for insert to authenticated with check (student_id = my_student_id() and status = 'pending'
  and exists (select 1 from attendance x where x.session_id = justifications.session_id and x.student_id = justifications.student_id and x.status = 'absent'));

create policy own on public.exams for all to authenticated using (teaches_assignment(assignment_id)) with check (teaches_assignment(assignment_id));
create policy own on public.exam_questions for all to authenticated
  using (exists (select 1 from exams e where e.id = exam_id)) with check (exists (select 1 from exams e where e.id = exam_id));
create policy read on public.session_checkins for select to authenticated using (false);

create policy read on public.requests for select to authenticated using (has_role('platform_admin', my_university()));
create policy handle on public.requests for update to authenticated
  using (has_role('platform_admin', my_university())) with check (has_role('platform_admin', my_university()));
drop policy read on public.audit_logs;
create policy read on public.audit_logs for select to authenticated
  using (has_role('platform_admin', university_id) or has_role('dept_admin', university_id));

create function public.teacher_set_syllabus(p_module uuid, p_text text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from module_assignments where module_id = p_module and teacher_id = my_teacher_id()) then raise exception 'not allowed'; end if;
  update modules set syllabus = p_text where id = p_module;
end $$;
revoke execute on function public.teacher_set_syllabus(uuid, text) from public, anon;
grant execute on function public.teacher_set_syllabus(uuid, text) to authenticated;
