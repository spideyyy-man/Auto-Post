# Content OS — Multi-Tenant WhatsApp SaaS Deployment Guide

## Architecture
- **Modular Monolith API (`saas/server.mjs`)**: Serves the Content OS frontend, existing Content OS studio APIs, Supabase-backed multi-tenant authentication, workspace RBAC, CRM & inbox, interactive WhatsApp messaging, Meta Cloud API webhooks, Razorpay billing, AI Knowledge Base (RAG), campaigns, analytics, and platform administration.
- **Independently Deployable Workers (`saas/workers/worker-runner.mjs`)**: Runs `automation`, `scheduler`, `ai`, `campaign`, `whatsapp`, and `billing` queues backed by Redis + BullMQ with durable job state in PostgreSQL.
- **Local Desktop Mode (`scripts/start-local.mjs`)**: Continues running independently using SQLite (`node:sqlite`) and file-backed workspaces without requiring PostgreSQL, Redis, or S3.

## Quick Start (Docker Production Stack)
1. Copy `docker/saas/.env.example` to `docker/saas/.env`.
2. Fill in `POSTGRES_PASSWORD`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `COS_PREVIEW_WRITE_CAPABILITY`, and a 64-hex-character `SAAS_SECRETS_KEY_V1`.
3. Optionally configure:
   - **Meta WhatsApp Cloud API**: `WA_META_APP_ID`, `WA_META_CONFIG_ID`, `WA_META_APP_SECRET`, `WA_META_WEBHOOK_URL`
   - **Razorpay Billing**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - **S3-Compatible Storage**: `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`
4. Launch:
   ```bash
   docker compose -f docker/saas/compose.yaml --env-file docker/saas/.env up -d --build
   ```
5. Verify probes:
   - API: `GET http://127.0.0.1:4600/health`
   - Workers: `docker compose -f docker/saas/compose.yaml ps`

## External Webhook Configuration
- **Meta WhatsApp Cloud API**
  - Callback URL: `https://<your-domain>/webhooks/meta` (or `/webhooks/meta/<accountId>`)
  - Verify Token: generated when creating a Meta Cloud account in Content OS (`Link` tab)
  - Subscribe to: `messages`
- **Razorpay**
  - Webhook URL: `https://<your-domain>/webhooks/razorpay`
  - Secret: `RAZORPAY_WEBHOOK_SECRET`
  - Events: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`

## Database Migrations (Supabase / PostgreSQL)
Apply in order (additive and idempotent):
1. `scripts/sql/saas/001_multi_tenant_core.sql`
2. `scripts/sql/saas/002_whatsapp_crm_messaging.sql`
3. `scripts/sql/saas/003_automations_campaigns_ai_billing.sql`
4. `scripts/sql/saas/004_rls_policies.sql`
5. `scripts/sql/saas/005_linkedin_unified_platform.sql`
6. `scripts/sql/saas/006_linkedin_rls.sql`
7. `scripts/sql/saas/007_instagram_automation_studio.sql`
8. `scripts/sql/saas/008_instagram_rls.sql`

To backfill existing single-owner `cos_studio_state` rows into default workspaces safely without data loss:
```sql
SELECT public.saas_migrate_legacy_cloud_workspaces();
```

## LinkedIn Official Integration Setup
- **Environment variables:** `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI` (`https://<your-domain>/api/saas/linkedin/oauth/callback`), `LINKEDIN_API_VERSION` (default `202601`), `LINKEDIN_SCOPES`.
- **Webhook URL:** `https://<your-domain>/webhooks/linkedin` (handles `GET ?challengeCode=...` HMAC-SHA256 validation and `POST` `X-LI-Signature` verification).
- **Permissions / Developer Portal approvals:**
  - Personal publishing uses **Share on LinkedIn** (`w_member_social`) + **Sign In with LinkedIn using OpenID Connect** (`openid`, `profile`, `email`).
  - Organization page publishing, comments, follower stats, and webhooks require **Community Management API** approval (`r_organization_social`, `w_organization_social`, `rw_organization_admin`).
  - Personal creator post analytics requires `r_member_postAnalytics`.
- **Official limitation:** LinkedIn does **not** expose a public direct-messaging or automated connection-request API. Content OS enforces `messagingSupported: false` and never scrapes profiles or automates unauthorized DMs.

## Instagram Official Integration Setup
- **Two strictly separated auth modes:**
  - **Instagram API with Instagram Login:** `IG_APP_ID`, `IG_APP_SECRET`, host `https://graph.instagram.com`, `instagram_business_*` scopes (legacy `business_*` retired Jan 27, 2025).
  - **Instagram API with Facebook Login:** `IG_FB_APP_ID`, `IG_FB_APP_SECRET`, host `https://graph.facebook.com`, `instagram_*` + `pages_*` scopes (required for `instagram_manage_insights` & Page-linked IG discovery).
- **Shared config:** `IG_REDIRECT_URI` (`https://<your-domain>/api/saas/instagram/oauth/callback`), `IG_WEBHOOK_VERIFY_TOKEN`, `IG_GRAPH_VERSION` (default `v22.0`).
- **Webhook URL:** `https://<your-domain>/webhooks/instagram` (`GET` hub.challenge verify + `POST` `X-Hub-Signature-256` HMAC-SHA256 verification).
- **Enforced Meta limits:** Private replies limited to **7 days**, **1 per comment**, **750/hr per account**. DMs limited to **24h window**; `HUMAN_AGENT` tag strictly manual human replies only (<=7 days). Publishing checked against live 50/24h quota.

## External Credentials Required for Live Integrations
- Live Meta Cloud API onboarding/sending requires a Meta Developer App, WhatsApp Business Account (WABA), System User Token, and HTTPS webhook endpoint.
- Live Razorpay credit purchases require verified `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`.
- Live S3 uploads require an S3/R2/MinIO bucket and credentials.
- Without these credentials, the platform stays functional, reports setup status honestly (`configured: false`), and never simulates fake live connections or payments.
