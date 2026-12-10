# Content OS — Multi-platform Publishing & Analytics Foundation

## Goal
Evolve the existing LinkedIn-first Content OS into a multi-platform publishing workspace without exposing post copy in this engineering plan. Preserve current LinkedIn drafting, approval, scheduling, outbox, and verification workflows while adding platform-aware destinations.

## Current implementation findings
- The project is currently LinkedIn-first. Weekly plans, post history, export parsing, scheduling policy, and direct publishing are built around LinkedIn.
- The approval dashboard already has Compose, Calendar, Analytics, and Accounts areas.
- The gallery stores a single platform per draft and supports creating a platform-specific variant from a source draft.
- The current direct publisher is Uplika-specific and validates exactly one LinkedIn account. Do not assume it can publish to every provider.
- YouTube OAuth currently requests read-only scope, holds its session in memory, and reports that publishing is disabled. It is not a durable publishing connection.
- Current analytics are derived from LinkedIn exports and local post history. They are not a unified live analytics service.
- Postiz workspace is explicitly offline planning only; its channel labels are not connected social accounts or live publishing destinations.
- Instagram workspace currently contains only a voice template; no verified Instagram publishing/analytics adapter was found.

## Product experience

### 1. Compose — choose destinations, then compose
- Start with destination selection: connected platform cards with checkboxes (LinkedIn, YouTube, Instagram, Facebook, Threads, X; only enabled/connected destinations selectable).
- Support both workflows:
  1. One shared post sent to several selected platforms.
  2. Platform-specific variants where the user edits copy, media, and format independently per destination.
- Use a shared draft as the source, then create per-platform variants. Do not silently assume the same media or text is valid on every platform.
- Show per-platform validation (character limits, media constraints, required fields, account status) before scheduling.
- Each destination is an explicit target with its own provider/account and publication result.

### 2. Scheduling
- Offer one shared date/time for all selected destinations by default.
- Allow per-platform time overrides when the user expands advanced scheduling.
- Show timezone explicitly (default Asia/Kolkata / IST) and convert/store timestamps in UTC.
- Validate each platform's scheduling window and media requirements independently.
- A batch is not one atomic external transaction: each platform target has its own state (draft, awaiting approval, queued, publishing, scheduled, published, failed, uncertain, cancelled).
- Retry only a target whose outcome is known safe. If a provider response is uncertain, reconcile remotely before retrying to prevent duplicates.

### 3. Approval & notifications
- Add a user setting: "Require approval before publishing" (default ON for safety).
- If ON, create an approval request and notify the user before any platform dispatch.
- Approval is per campaign revision and destination set. Any edit to text, media, account, or schedule invalidates prior approval.
- Support approve all destinations or approve/reject individual platform targets.
- Notification should deep-link to the exact review screen; include destination names and scheduled time, not full post copy.
- If OFF, only validated, explicitly scheduled targets may enter the queue. The setting must be visible and auditable.

### 4. Analytics
- Add an Analytics page with a platform dropdown. Default to Overview (all enabled platforms).
- Overview compares enabled platforms with clear freshness timestamps and source labels.
- Selecting a platform opens a detailed platform dashboard. When multiple accounts are introduced, show an account selector within that platform.
- Detail sections: reach/impressions/views, engagement totals and rate (define denominator per platform), likes/reactions, comments, shares/reposts, saves, follower/subscriber change, profile/channel visits where available, post-level performance, time-series trends, audience breakdown where available, top/bottom posts, and export.
- Only show metrics actually returned by that platform's API/export. Unsupported metrics must display "Not available from this provider", not zero.
- Every metric carries period, timezone, source, last-synced time, and freshness state. Never compare unlike platform metrics as if they were identical.
- Preserve LinkedIn export import as a supported analytics source until a verified LinkedIn analytics API is available.

### 5. Settings — Accounts
- Show one connection card per supported platform with Connect / Reconnect / Disconnect, connection status, account identity, granted scopes, last checked, and capabilities.
- Separate capabilities explicitly: analytics read, publish, schedule, media upload. A connected account does not imply all capabilities.
- Credentials and refresh tokens stay server-side/local secure storage; never return tokens or client secrets to the UI.
- OAuth state/PKCE, exact redirect URI, least-privilege scopes, token refresh, revocation, and disconnect cleanup are required.
- Design data model for multiple accounts now, while limiting the initial UI to one active account per platform. Do not make the schema platform-only.

## Data model (SQLite)
- platforms(id, display_name, enabled, adapter_key)
- social_accounts(id, platform_id, provider_account_id, display_name, status, scopes_json, capabilities_json, connected_at, last_checked_at, token_ref)
- campaigns(id, title, created_at, updated_at, status, approval_required, timezone)
- campaign_revisions(id, campaign_id, revision, created_at, content_digest)
- platform_posts(id, campaign_revision_id, social_account_id, platform_id, text, media_manifest, scheduled_at_utc, status, remote_post_id, last_error, published_at, analytics_synced_at)
- approvals(id, campaign_revision_id, target_set_digest, state, requested_at, decided_at, decided_by)
- analytics_snapshots(id, social_account_id, platform_id, period_start, period_end, metric_key, metric_value, source, fetched_at, freshness)
- notifications(id, kind, payload_json, created_at, read_at)
- provider_events(id, platform_post_id, event_type, payload_redacted, created_at)

Unique/idempotency constraints should prevent duplicate target dispatch for the same approved revision and account. Foreign keys preserve account/campaign history when a connection is disconnected (soft disconnect; never cascade-delete historical analytics).

## Adapter contract
Each platform adapter must independently implement only capabilities it truly supports:
- connect/status/disconnect
- validateDraft
- uploadMedia
- createOrSchedulePost
- reconcilePost
- fetchAnalytics
- capability metadata

No shared "universal publish" assumption. Provider-specific payloads and media rules remain in adapters. Publishing requires explicit verified account IDs, capability checks, idempotency, and remote readback/reconciliation.

## Rollout phases
1. Inventory current routes/UI/database and preserve LinkedIn behavior with regression tests.
2. Add normalized campaign/revision/account/target schema and migrate existing LinkedIn drafts/schedules/history without losing IDs or status.
3. Build destination selector and per-platform variants in Compose; keep existing single-platform flow working.
4. Add settings account cards and durable connection state; do not mark YouTube publishing-ready until write scopes and an actual upload/schedule adapter are implemented and verified.
5. Implement cross-platform dispatch as independent target jobs with per-target approvals, idempotency and reconciliation.
6. Add analytics overview + platform dropdown + detailed account-aware dashboards with explicit source/freshness.
7. Add approval notifications and user preference; default approval ON.
8. Test with mocked providers and sandbox/test accounts, then platform-by-platform live acceptance. Never use personal production accounts for unverified publishing tests.

## Non-goals for first release
- Multiple connected accounts per platform in the UI (schema supports it; UI can initially enforce one active account per platform).
- Pretending local planning channels are real connections.
- Showing fabricated analytics or treating unavailable metrics as zero.
- Broadcasting identical content/media to every platform without validation.
