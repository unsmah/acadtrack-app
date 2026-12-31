-- AcadTrack core schema. Every tenant row carries university_id and composite
-- foreign keys make cross-university links impossible.
create type public.app_role as enum ('student','teacher','dept_admin','platform_admin');
create type public.account_status as enum ('active','suspended','disabled');
create type public.student_status as enum ('active','repeating','suspended','graduated');
create type public.attendance_status as enum ('present','absent','late','excused');

create table public.universities (
  id uuid primary key default gen_random_uuid(),
  name text not null, code text not null unique,
  country text default 'DZ', locale_default text default 'ar',
  created_at timestamptz not null default now()
);
create table public.academic_years (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities on delete cascade,
  label text not null, starts_on date not null, ends_on date not null,
  is_current boolean not null default false,
  check (ends_on > starts_on),
  unique (university_id, label), unique (id, university_id)
);
create unique index one_current_year on public.academic_years (university_id) where is_current;
create table public.semesters (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null,
  academic_year_id uuid not null,
  index smallint not null check (index in (1,2)),
  starts_on date not null, ends_on date not null,
  check (ends_on > starts_on),
  unique (academic_year_id, index), unique (id, university_id),
  foreign key (academic_year_id, university_id) references public.academic_years (id, university_id) on delete cascade
);
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities on delete cascade,
  name text not null, code text not null,
  unique (university_id, code), unique (id, university_id)
);
create table public.specialties (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null, department_id uuid not null,
  name text not null, code text not null,
  level text not null check (level in ('L1','L2','L3','M1','M2','PhD')),
  unique (department_id, code), unique (id, university_id),
  foreign key (department_id, university_id) references public.departments (id, university_id) on delete cascade
);
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null, specialty_id uuid not null, semester_id uuid not null,
  name text not null check (btrim(name) <> ''),
  capacity int check (capacity > 0),
  unique (specialty_id, semester_id, name), unique (id, university_id), unique (id, specialty_id),
  foreign key (specialty_id, university_id) references public.specialties (id, university_id) on delete cascade,
  foreign key (semester_id, university_id) references public.semesters (id, university_id) on delete cascade
);
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  university_id uuid not null references public.universities on delete cascade,
  first_name text not null check (btrim(first_name) <> ''),
  last_name text not null check (btrim(last_name) <> ''),
  email text not null, phone text, locale text,
  status public.account_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, university_id)
);
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null, university_id uuid not null,
  department_id uuid, role public.app_role not null,
  unique nulls not distinct (user_id, university_id, role, department_id),
  check (role <> 'dept_admin' or department_id is not null),
  foreign key (user_id, university_id) references public.profiles (id, university_id) on delete cascade,
  foreign key (department_id, university_id) references public.departments (id, university_id) on delete cascade
);
create table public.students (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null,
  profile_id uuid not null unique,
  student_number text not null check (btrim(student_number) <> ''),
  specialty_id uuid not null, group_id uuid,
  enrollment_year smallint check (enrollment_year between 1970 and 2100),
  status public.student_status not null default 'active',
  unique (university_id, student_number), unique (id, university_id),
  foreign key (profile_id, university_id) references public.profiles (id, university_id) on delete cascade,
  foreign key (specialty_id, university_id) references public.specialties (id, university_id),
  foreign key (group_id, specialty_id) references public.groups (id, specialty_id)
);
create table public.teachers (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null,
  profile_id uuid not null unique,
  department_id uuid not null,
  title text, hire_date date, employee_number text,
  unique (id, university_id),
  foreign key (profile_id, university_id) references public.profiles (id, university_id) on delete cascade,
  foreign key (department_id, university_id) references public.departments (id, university_id)
);
create table public.modules (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null, specialty_id uuid not null, semester_id uuid not null,
  name text not null check (btrim(name) <> ''), code text not null check (btrim(code) <> ''),
  coefficient numeric(4,2) not null default 1 check (coefficient > 0),
  credits smallint not null default 0 check (credits >= 0),
  unique (specialty_id, semester_id, code), unique (id, specialty_id, university_id),
  foreign key (specialty_id, university_id) references public.specialties (id, university_id) on delete cascade,
  foreign key (semester_id, university_id) references public.semesters (id, university_id)
);
create table public.module_assignments (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null, specialty_id uuid not null,
  module_id uuid not null, group_id uuid not null, teacher_id uuid not null,
  unique (module_id, group_id, teacher_id),
  foreign key (module_id, specialty_id, university_id) references public.modules (id, specialty_id, university_id) on delete cascade,
  foreign key (group_id, specialty_id) references public.groups (id, specialty_id) on delete cascade,
  foreign key (teacher_id, university_id) references public.teachers (id, university_id)
);
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.module_assignments,
  scheduled_at timestamptz not null, room text,
  unique (assignment_id, scheduled_at)
);
create table public.attendance (
  session_id uuid not null references public.sessions on delete cascade,
  student_id uuid not null references public.students on delete cascade,
  status public.attendance_status not null,
  primary key (session_id, student_id)
);
create table public.evaluations (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.module_assignments,
  title text not null check (btrim(title) <> ''),
  kind text not null check (kind in ('td','tp','test','exam','resit')),
  max_score numeric(5,2) not null default 20 check (max_score > 0),
  published boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.grades (
  evaluation_id uuid not null references public.evaluations on delete cascade,
  student_id uuid not null references public.students on delete cascade,
  score numeric(5,2) not null check (score >= 0),
  primary key (evaluation_id, student_id)
);
create table public.audit_logs (
  id bigint generated always as identity primary key,
  university_id uuid not null,
  actor_id uuid, action text not null, entity text not null,
  data jsonb not null, created_at timestamptz not null default now()
);

create index on public.semesters (university_id);
create index on public.specialties (university_id);
create index on public.groups (semester_id);
create index on public.profiles (university_id);
create index on public.user_roles (department_id);
create index on public.students (group_id);
create index on public.students (specialty_id);
create index on public.teachers (department_id);
create index on public.modules (semester_id);
create index on public.module_assignments (teacher_id);
create index on public.module_assignments (group_id);
create index on public.attendance (student_id);
create index on public.evaluations (assignment_id);
create index on public.grades (student_id);
