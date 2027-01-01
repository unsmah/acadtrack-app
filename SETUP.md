# AcadTrack on GitHub Pages + Supabase

Live: https://unsmah.github.io/acadtrack-app/ · Sign in: /login.html

## Daily use
1. Head of department: **Structure** (specialties, groups, modules), then **Users** (create teachers and students, or import CSV; temporary passwords are shown once), place students in groups, then **Structure** (assignments, timetable, calendar).
2. Teacher: **Sessions** (QR/code check-in or manual sheet), **Grades** (publish when ready), **Exams**.
3. Student: confirm attendance, follow grades, justify absences, message teachers.

## Rules used for averages (provisional, adjust to your regulations)
Module average = exam × exam weight + continuous assessment × (1 − weight); a resit replaces the exam if higher.
At risk: average below 10 or 3 or more absences. Transcripts are not official documents.

## Not included
Online payment, email/SMS/push notifications, password reset by email, NFC card scan, AI question generation or risk
prediction, parent portal, live geofence map. Some public marketing pages still advertise these.

## Code
`assets/portal/` pages logic · `supabase/migrations/` database and security · `supabase/functions/admin-users/` account creation ·
`supabase/tests/security_test.sql` local-only security tests. The old demo prototype is in Git history (commit fec2eaa).
