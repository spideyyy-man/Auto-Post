# Content OS — Complete Product & Code Audit

**Repository:** `D:\spideyy\Marketing Content\linkedin` (`cloud-saas-migration`, HEAD `7ab9d66`)
**Date:** 2026-12-31
**Scope:** End-to-end audit across UI → API Router → Services → Database (PostgreSQL & SQLite) → Worker Queue → Official External Providers.

> **Status note (2027-01-01):** The matrix below records the state *before* the Instagram and Automation Studio expansion. Rows marked **Missing** for Instagram (OAuth, media and publishing, comment automations, DM automation, insights), the **Partially Implemented** Unified Inbox, and the modular Automation Studio have since been implemented in `saas/instagram/*`, `saas/automations/*`, `scripts/studio-cloud-instagram*.js` and `saas/unified-inbox.mjs`. They are covered by `test-saas-instagram-core`, `test-saas-instagram-automations`, `test-saas-automation-studio` and `test-saas-unified-e2e` against **mocked** Meta APIs; live use still needs credentials and App Review. Browser operability for computer-use agents is covered in `docs/COMPUTER_USE.md`.

## 1. Classification Key
- **Implemented & Verified** — Implemented end-to-end with passing automated tests (note: external providers tested via deterministic mocks where live credentials are absent).
- **Implemented (Needs Improvement)** — Working baseline with concrete UX, API-coverage, or hardening gaps identified below.
- **Partially Implemented** — Backend or UI slice exists, missing full end-to-end parity.
- **Missing** — Not yet present in the repository (scheduled for implementation in this expansion).
- **Blocked by External API Approval** — Code implemented/ready, live usage requires Meta/LinkedIn App Review, Advanced Access, or credentials.
- **Unsupported by Official API** — Explicitly prohibited or unavailable under official platform APIs.

## 2. Platform & Module Audit Matrix

| Area | Feature | Trace (UI → API → Service → DB → Provider) | Status | Key Findings & Gaps |
|---|---|---|---|---|
| **WhatsApp** | Multi-account Baileys & Meta Cloud API | `studio-cloud-whatsapp.js` → `/api/whatsapp`, `/api/saas/accounts` → `saas/whatsapp/accounts.mjs` → `saas_whatsapp_accounts` / `saas_whatsapp_credentials` → `provider-meta.mjs` / `workers/whatsapp/server.mjs` | Implemented & Verified (live Meta blocked on credentials) | Preserve Baileys as local compatibility only; keep clear unofficial ban-risk disclosure. |
| **WhatsApp** | Interactive Buttons, Lists & Template Buttons | `saas/whatsapp/interactive.mjs` → `provider-meta.mjs` | Implemented (Needs Improvement) | Missing official `location`, `location_request_message`, **WhatsApp Flows (`flow`)**, and **Product/Catalog (`product`/`product_list`)** builders. |
| **WhatsApp** | 24h Customer Service Window, Opt-in, Campaigns | `saas/crm.mjs`, `saas/campaigns.mjs` → `saas_campaigns` | Implemented & Verified | Batching, suppression, retries, idempotency, and credit refund on definite 4xx failure work cleanly. |
| **LinkedIn** | OAuth 2.0 (PKCE S256), Orgs & Encrypted Tokens | `studio-cloud-linkedin.js` → `/api/saas/linkedin/oauth/*` → `saas/linkedin/auth.mjs` → `saas_oauth_states` / `saas_linkedin_credentials` | Implemented & Verified (live OAuth needs LinkedIn app approval) | Strictly follows official `/v2/userinfo` + `/rest/organizationAcls`. |
| **LinkedIn** | Publishing (`text`, `image`, `multi_image`, `video`, `document`, `article`) | `studio-cloud-linkedin-ui.js` → `/api/saas/linkedin/posts` → `publishing.mjs` / `media.mjs` → `worker-runner.mjs` → `/rest/posts` | Implemented (Needs Improvement) | Missing organic **Polls** (`poll`, 2–4 options, `ONE_DAY`–`FOURTEEN_DAYS`). |
| **LinkedIn** | Analytics, Comments & Engagement | `analytics.mjs`, `engagement.mjs`, `webhooks.mjs` | Implemented (Needs Improvement) | Missing **best-time suggestions** from real historical data and **content-type performance comparison**. |
| **LinkedIn** | Automated DMs / Connection Requests | Blocked in `permissions.mjs` (`messagingSupported: false`) | Unsupported by Official API | LinkedIn public/Community Management APIs do not expose general DMs or connection automation. |
| **Instagram** | OAuth 2.0 (Instagram Login vs Facebook Login) | Not present | **Missing** (Priority 1) | Must strictly separate `graph.instagram.com` (`instagram_business_*` scopes) from `graph.facebook.com` (`instagram_*` + `pages_*` scopes). Never mix hosts/scopes. |
| **Instagram** | Media Sync, Reels Grid & Publishing (`image`, `carousel`, `reel`, `video`) | Not present | **Missing** (Priority 1) | Need `/media`, `/media_publish`, `content_publishing_limit` quota check, child carousel containers, Reel `cover_url` + status polling. |
| **Instagram** | **Instagram Comment Automations** (Reel picker, every eligible Reel, public + private reply) | Not present | **Missing** (Priority 1) | Must enforce 7-day private reply rule, 1 private reply per comment, 750/hr rate limit, `UNIQUE(rule_id, ig_comment_id)` dedupe, and surface Reels webhook caveats honestly. |
| **Instagram** | **Instagram DM Automation** & 24h Window / `HUMAN_AGENT` | Not present | **Missing** (Priority 1) | Must enforce 24h standard window, forbid automated `HUMAN_AGENT` usage, support <=13 quick replies (20 chars) and generic templates. |
| **Instagram** | Insights & Account Dashboard | Not present | **Missing** (Priority 2) | Honest `available: false` when `instagram_manage_insights` / scopes absent. |
| **Automation Engine** | Cross-platform triggers, conditions, actions, templates | `saas/automations.mjs` (monolithic) | Implemented (Needs Improvement) | Tightly coupled single file; lacks modular `triggers/conditions/actions/executions/engine`, 1-click **Automation Studio** templates, explicit cycle/depth loop protection, manual safe replay, and Instagram triggers/actions. |
| **Unified Inbox** | Multi-channel Inbox | `saas/unified-inbox.mjs` | Partially Implemented | Covers `whatsapp` + `linkedin` only; missing `instagram_dm` and `instagram_comment`, clear DM-vs-Comment badges, and explicit human-takeover toggle across channels. |
| **CRM** | Leads, CSV Import, Dedupe & Attribution | `saas/leads.mjs` | Implemented (Needs Improvement) | Missing `instagram_comment` / `instagram_dm` sources, `source_media_id`/`source_comment_id`, IGSID-safe deduplication (never match solely on similar name). |
| **Content Studio** | AI Writer, Brand Voices & Multi-Platform Pack | `saas/content-studio.mjs` | Implemented (Needs Improvement) | Missing **Brand Voice Profiles** (`saas_brand_voices`) and **1 idea → 4 genuinely adapted drafts** (IG Post + Reel Caption + LinkedIn Post + WhatsApp Draft). |
| **Calendar** | Day/Week/Month + Drag-Drop | `saas/calendar.mjs` | Implemented (Needs Improvement) | Missing Instagram scheduled posts in calendar aggregation. |
| **Analytics** | Cross-Platform Reporting & Funnel | `saas/analytics.mjs` | Implemented (Needs Improvement) | Missing Instagram stats, lead conversion funnel, platform comparison, top-performing content & automations. |
| **Security & Multi-Tenancy** | Workspace membership resolution, AES-256-GCM vault, RLS, HMAC webhooks | `saas/auth.mjs`, `security.mjs`, `004_rls_policies.sql`, `006_linkedin_rls.sql` | Implemented & Verified | Add `instagram:read`/`instagram:manage` RBAC permissions, `verifyInstagramWebhookSignature`, `007`/`008` RLS policies. Live Postgres RLS execution requires CI/Postgres container. |
| **Billing** | Shared Atomic Wallet & Razorpay | `saas/billing.mjs` | Implemented & Verified (live Razorpay needs keys + checkout modal) | Add Instagram, multi-platform AI pack, and Automation Studio pricing seeds into existing `saas_credit_pricing` (zero duplicate wallets). |
| **UI / UX** | Navigation & Progressive Disclosure | `studio-cloud-linkedin.js`, `studio-cloud-saas.js` | Implemented (Needs Improvement) | Add `Instagram` and `Automation Studio` directly in SaaS sidebar with simple rule builder, Reel selector, live preview & test mode. |

## 3. Critical Architectural Findings Fixed / Guarded in This Expansion
1. **Event bus method safety:** Earlier LinkedIn modules called `events.emit` instead of `events.publish` (fixed prior to this audit). All new Instagram & Automation Studio modules use `events.publish`.
2. **PostgreSQL vs SQLite parity:** All new tables, checks, and pricing seeds are written additively in both `007_instagram_automation_studio.sql` / `008_instagram_rls.sql` and `saas/db/sqlite-adapter.mjs` with guarded `ALTER TABLE` upgrades for existing local DBs.
3. **Never mix Meta auth hosts or scopes:** `saas/instagram/auth.mjs` explicitly stores `auth_mode` (`instagram_login` vs `facebook_login`) and `api_host` (`graph.instagram.com` vs `graph.facebook.com`) per account so scopes and endpoints never cross-contaminate.
4. **Loop protection in Automation Studio:** `saas/automations/engine.mjs` enforces `maxDepth = 3` and tracks `visitedFlowIds` per chain so two workflows can never trigger each other indefinitely.
5. **Private reply policy enforcement:** `saas/instagram/comments.mjs` strictly rejects private replies older than 7 days, duplicate private replies to the same comment (`409` + DB unique index), and enforces the `750/hr` cap per account.
6. **Human agent tag safety:** `saas/instagram/messaging.mjs` refuses `HUMAN_AGENT` on automated sends; it is allowed only on manual human replies inside the 7-day window.
