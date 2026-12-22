-- Preview-only durable quotas. Reuse authenticated JWT and server capability.
begin;
create table cos_preview_private.ai_project_quota (
 window_kind text not null check (window_kind in ('day','month')),
 window_start date not null,
 used integer not null default 0 check (used >= 0),
 primary key(window_kind,window_start)
);
create table cos_preview_private.ai_tenant_quota (
 owner_id uuid not null references auth.users(id) on delete cascade,
 utc_day date not null,
 used integer not null default 0 check (used >= 0),
 primary key(owner_id,utc_day)
);
alter table cos_preview_private.ai_project_quota enable row level security;
alter table cos_preview_private.ai_tenant_quota enable row level security;
revoke all on cos_preview_private.ai_project_quota, cos_preview_private.ai_tenant_quota from public, anon, authenticated;

create function cos_preview_private.reserve_ai_quota()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
 v_owner uuid := auth.uid();
 v_proof text := (nullif(current_setting('request.headers',true),'')::jsonb)->>'x-cos-preview-proof';
 v_day date := (statement_timestamp() at time zone 'UTC')::date;
 v_month date := date_trunc('month',v_day::timestamp)::date;
 v_month_used integer;
 v_day_used integer;
 v_tenant_used integer;
begin
 if v_owner is null or v_proof is null or length(v_proof) <> 64
    or not exists (
      select 1 from cos_preview_private.write_config c
      where c.singleton and c.capability_digest = pg_catalog.sha256(pg_catalog.convert_to(v_proof,'UTF8'))
    ) then
   raise exception 'Preview quota denied' using errcode='42501';
 end if;
 -- Acquire locks in a fixed order. All callers serialize on the project month
 -- row, including invocations handled by different serverless instances.
 insert into cos_preview_private.ai_project_quota(window_kind,window_start)
 values ('month',v_month) on conflict do nothing;
 select used into strict v_month_used from cos_preview_private.ai_project_quota
 where window_kind='month' and window_start=v_month for update;
 if v_month_used >= 100 then return false; end if;
 insert into cos_preview_private.ai_project_quota(window_kind,window_start)
 values ('day',v_day) on conflict do nothing;
 select used into strict v_day_used from cos_preview_private.ai_project_quota
 where window_kind='day' and window_start=v_day for update;
 if v_day_used >= 20 then return false; end if;
 insert into cos_preview_private.ai_tenant_quota(owner_id,utc_day)
 values (v_owner,v_day) on conflict do nothing;
 select used into strict v_tenant_used from cos_preview_private.ai_tenant_quota
 where owner_id=v_owner and utc_day=v_day for update;
 if v_tenant_used >= 5 then return false; end if;
 update cos_preview_private.ai_project_quota set used=used+1
 where (window_kind='month' and window_start=v_month) or (window_kind='day' and window_start=v_day);
 update cos_preview_private.ai_tenant_quota set used=used+1 where owner_id=v_owner and utc_day=v_day;
 return true;
end;
$$;
revoke all on function cos_preview_private.reserve_ai_quota() from public, anon, authenticated;
grant execute on function cos_preview_private.reserve_ai_quota() to authenticated;
create function public.cos_preview_reserve_ai_quota()
returns boolean language sql security invoker set search_path = '' as $$
 select cos_preview_private.reserve_ai_quota()
$$;
revoke all on function public.cos_preview_reserve_ai_quota() from public, anon, authenticated;
grant execute on function public.cos_preview_reserve_ai_quota() to authenticated;
commit;
