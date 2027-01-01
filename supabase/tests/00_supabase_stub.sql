create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
create schema auth; create table auth.users(id uuid primary key, email text unique);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::json->>'sub')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001','head@test.dz'),('a0000000-0000-0000-0000-000000000002','teacher@test.dz'),
 ('a0000000-0000-0000-0000-000000000003','s1@test.dz'),('a0000000-0000-0000-0000-000000000004','s2@test.dz'),
 ('a0000000-0000-0000-0000-000000000005','stranger@test.dz');
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
