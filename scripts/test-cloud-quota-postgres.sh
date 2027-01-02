#!/usr/bin/env bash
set -euo pipefail
# All database credentials are disposable service-container fixtures.
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/test-cos-preview-ai-quota.sql
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
reserve() {
 local user="$1"
 psql -X -qAt -v ON_ERROR_STOP=1 -c "set role authenticated; set request.jwt.claim.sub = '10000000-0000-4000-8000-00000000000${user}'; set request.headers = '{\"x-cos-preview-proof\":\"$(printf 'a%.0s' {1..64})\"}'; select public.cos_preview_reserve_ai_quota();"
}
export -f reserve
# 16 simultaneous requests to the same tenant: only five may succeed.
pids=()
for n in $(seq 1 16); do reserve 1 >"$work/$n" & pids+=("$!"); done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(grep -hxc t "$work/"* | awk '{s+=$1} END{print s}')" = 5
test "$(grep -hxc f "$work/"* | awk '{s+=$1} END{print s}')" = 11
# Three different tenants have independent quota; the project caps at 20.
for u in 2 3 4; do
 for n in $(seq 1 5); do test "$(reserve "$u")" = t; done
done
test "$(reserve 5)" = f
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select used from cos_preview_private.ai_project_quota where window_kind='day' and window_start=(statement_timestamp() at time zone 'UTC')::date) <> 20 then raise exception 'daily counter mismatch'; end if;
 if (select used from cos_preview_private.ai_project_quota where window_kind='month' and window_start=date_trunc('month',statement_timestamp() at time zone 'UTC')::date) <> 20 then raise exception 'monthly counter mismatch'; end if;
 if (select count(*) from cos_preview_private.ai_tenant_quota where utc_day=(statement_timestamp() at time zone 'UTC')::date and used=5) <> 4 then raise exception 'tenant counter mismatch'; end if;
end $$;
-- Simulate prior successful requests within the same month but earlier days.
update cos_preview_private.ai_project_quota set used=99 where window_kind='month' and window_start=date_trunc('month',statement_timestamp() at time zone 'UTC')::date;
update cos_preview_private.ai_project_quota set used=0 where window_kind='day' and window_start=(statement_timestamp() at time zone 'UTC')::date;
SQL
test "$(reserve 5)" = t
test "$(reserve 6)" = f
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
 if (select used from cos_preview_private.ai_project_quota where window_kind='month' and window_start=date_trunc('month',statement_timestamp() at time zone 'UTC')::date) <> 100 then raise exception 'monthly cap mismatch'; end if;
 if (select used from cos_preview_private.ai_project_quota where window_kind='day' and window_start=(statement_timestamp() at time zone 'UTC')::date) <> 1 then raise exception 'denied reservation changed counter'; end if;
end $$;
SQL
echo 'Durable quota policy, permissions, rollover and parallel reservations passed.'
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/cos-preview-publisher.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/test-cos-preview-publisher.sql
echo 'Publisher settings and ledger isolation passed.'
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/001_multi_tenant_core.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/002_whatsapp_crm_messaging.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/003_automations_campaigns_ai_billing.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/004_rls_policies.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/005_linkedin_unified_platform.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/006_linkedin_rls.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/007_instagram_automation_studio.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/008_instagram_rls.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/sql/saas/test-saas-migrations.sql
echo 'Multi-tenant SaaS migrations and RLS cross-tenant isolation passed.'
