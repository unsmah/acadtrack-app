# AcadTrack: working core

The app is in `app/`. The original prototype pages are unchanged and still run on demo data.

## Setup (about five steps)
1. Supabase: use an empty development project. In **SQL Editor** run, in order:
   `supabase/migrations/202612310001_core_schema.sql`, then `202612310002_security.sql`, then `supabase/seed.sql`.
2. **Authentication → Sign In / Providers**: turn OFF "Allow new users to sign up".
3. **Authentication → Users → Add user** (tick "Auto Confirm") for the department head. Then in SQL Editor:
   ```sql
   select public.bootstrap_dept_admin('head@example.com','First','Last','40000000-0000-0000-0000-000000000001');
   ```
4. Put your project URL and **publishable** key in `app/config.js`. Never the secret / service_role key.
5. Host the repository as a static site (Cloudflare Pages or GitHub Pages, no build command) and open `/app/`.

## Daily use
- For each teacher or student: create the login in Supabase, then register the same email under **Add user**.
- Department head: create groups and modules, place students in groups, assign teachers.
- Teacher: create sessions, mark attendance, enter grades, tick "Visible to students".
- Everyone should change their temporary password after the first sign-in.

## Works now
Login, roles, user registration and suspension, groups, modules, teacher assignment, sessions,
attendance, evaluations, grades with publication, student view, Arabic/French/English, audit trail of grade and attendance changes.

## Not built yet
Messaging, reports and PDF export, exam generator (still the local demo), schedules, absence justifications,
final averages and transcripts, analytics, self-signup, password reset by email, wiring of the original prototype pages.

## Before real student data
Test on your Supabase project with dummy accounts, agree the grading rules, set up backups, and check your
university's obligations under Algerian Law 18-07.

## Tests (local PostgreSQL 15+, throwaway database only)
Load `supabase/tests/00_supabase_stub.sql`, both migrations, `seed.sql`, then `supabase/tests/security_test.sql`.
