-- Run on the disposable Actions Postgres service, never on a live database.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.cos_studio_state(owner_id uuid primary key references auth.users(id),version bigint default 0,payload jsonb default '{}',updated_at timestamptz default now());
\ir cos-preview-write.sql
\ir cos-preview-ai-quota.sql
insert into cos_preview_private.write_config values(true,pg_catalog.sha256(pg_catalog.convert_to(repeat('a',64),'UTF8')));
insert into auth.users(id) select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid from generate_series(1,8) i;
-- Old windows must not count toward current limits.
insert into cos_preview_private.ai_project_quota values ('month',(date_trunc('month',statement_timestamp() at time zone 'UTC')-interval '1 month')::date,100),('day',(statement_timestamp() at time zone 'UTC')::date-1,20);
insert into cos_preview_private.ai_tenant_quota values ('10000000-0000-4000-8000-000000000001',(statement_timestamp() at time zone 'UTC')::date-1,5);
set role anon;
do $$ begin
 begin perform public.cos_preview_reserve_ai_quota(); raise exception 'anonymous accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$ begin
 begin perform public.cos_preview_reserve_ai_quota(); raise exception 'proof missing accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.headers',jsonb_build_object('x-cos-preview-proof',repeat('b',64))::text,false);
 begin perform public.cos_preview_reserve_ai_quota(); raise exception 'wrong proof accepted'; exception when insufficient_privilege then null; end;
 begin perform used from cos_preview_private.ai_project_quota; raise exception 'direct read accepted'; exception when insufficient_privilege then null; end;
 begin update cos_preview_private.ai_tenant_quota set used=0; raise exception 'direct mutation accepted'; exception when insufficient_privilege then null; end;
 perform set_config('request.headers',jsonb_build_object('x-cos-preview-proof',repeat('a',64))::text,false);
 perform set_config('request.jwt.claim.sub','',false);
 begin perform public.cos_preview_reserve_ai_quota(); raise exception 'missing identity accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
