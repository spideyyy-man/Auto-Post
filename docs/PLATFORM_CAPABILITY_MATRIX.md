# Official Platform Capability Matrix (WhatsApp, Instagram, LinkedIn)

**Last verified:** 2026-12-31 against official Meta (`developers.facebook.com`) and Microsoft Learn (`learn.microsoft.com`) documentation.

## 1. Instagram — Two Distinct Official Auth Paths (NEVER Mix)

| Attribute | Instagram API with **Instagram Login** | Instagram API with **Facebook Login** |
|---|---|---|
| Account types | Professional (Business or Creator) | Professional (Business or Creator) **linked to a Facebook Page** |
| OAuth dialog | `https://api.instagram.com/oauth/authorize` | `https://www.facebook.com/{v}/dialog/oauth` |
| Token exchange | `POST https://api.instagram.com/oauth/access_token` → `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token` (60 days) | `GET https://graph.facebook.com/{v}/oauth/access_token` + Page discovery via `/me/accounts` |
| Token refresh | `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` (token >=24h old, unexpired → +60 days) | Re-exchange / System User / Page token management |
| API host | `https://graph.instagram.com` | `https://graph.facebook.com` |
| Active scopes | `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_business_manage_messages` *(legacy `business_*` retired Jan 27, 2025)* | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages`, `instagram_manage_insights`, `pages_show_list`, `pages_messaging` |
| Auxiliary limits | No Facebook Page required; lacks certain Page-backed insights / ad-account features | Requires linked Facebook Page; broader Graph insights & Page-backed assets |

## 2. Instagram Feature Capabilities

| Feature | Endpoint | Required Scopes | App Review / Advanced Access | Rate Limits / Windows | Known Limitations | Content OS Status |
|---|---|---|---|---|---|---|
| Media list & Reels grid | `GET /{ig_id}/media` | `*_basic` | Standard for own test accounts; Advanced Access for public users | BUC call-based quota | Private accounts excluded | **Implementing** (`saas/instagram/media.mjs`) |
| Single Image / Reel / Video Publish | `POST /{ig_id}/media` → `POST /{ig_id}/media_publish` | `*_content_publish` | Yes (Advanced Access) | **50 posts / 24h rolling** (check `GET /{ig_id}/content_publishing_limit`; code 9 subcode `2207042`) | Video/Reels require polling `status_code=FINISHED` | **Implementing** (`saas/instagram/publishing.mjs`) |
| Carousel Publish | Child containers (`is_carousel_item=true`) → Parent (`media_type=CAROUSEL`) → `media_publish` | `*_content_publish` | Yes | Counts as 1 post against daily limit | Child items take no caption | **Implementing** |
| Read & Public Reply Comments | `GET /{media_id}/comments`, `POST /{comment_id}/replies` | `*_manage_comments` | Yes (Advanced Access) | BUC quota | Private accounts excluded; album comment webhooks omit album ID | **Implementing** (`saas/instagram/comments.mjs`) |
| **Private Reply to Comment** | `POST /{ig_or_page_id}/messages` (`recipient: { comment_id }`) | `*_manage_comments` + `*_manage_messages` (+ `pages_messaging` for FB path) | Yes (Advanced Access) | **7-day window** from comment timestamp; **1 private reply per comment**; **750 req/hr/account** | Follow-up requires user to reply first (unlocks 24h DM window). Webhook delivery on Reels/albums has known Meta caveats (verify live event delivery per account). | **Implementing** with strict guards |
| Direct Messages (Inbound/Outbound) | `POST /{ig_or_page_id}/messages`, `messages` webhook | `*_manage_messages` (+ `pages_messaging`) | Yes (Advanced Access) | **24h standard window** (`RESPONSE`); **`HUMAN_AGENT` up to 7 days** (human-only, NO bots/bulk) | Quick replies max **13**, title max **20 chars**; email/phone quick replies disabled on IG | **Implementing** (`saas/instagram/messaging.mjs`) |
| Story Replies & Mentions | `messages` / `mentions` webhooks | `*_manage_messages` / `*_manage_comments` | Yes | Standard 24h window | Private-account mentions suppressed; `story_insights` emitted only after 24h lifespan | **Implementing** (webhook ingestion + triggers) |
| Insights & Analytics | `GET /{ig_id}/insights`, `GET /{media_id}/insights` | `instagram_manage_insights` (FB Login) / `instagram_business_basic` where supported | Yes | BUC quota | Very low counts may return threshold errors / `-1`; unavailable metrics shown honestly as `—` | **Implementing** (`saas/instagram/analytics.mjs`) |
| Scraping / Automated Unsolicited DMs | N/A | N/A | Prohibited | N/A | Violates Meta Terms | **Unsupported (Blocked)** |

## 3. WhatsApp Business Platform (Meta Cloud API)

| Feature | Endpoint | Key Rules & Limits | Content OS Status |
|---|---|---|---|
| Text, Media, Templates | `POST /{phone_number_id}/messages` | 24h customer service window for free-form messages; approved template required outside window | Implemented & Verified (mocked) |
| Reply Buttons & Lists | `type: "interactive"` (`button` ≤3, `list` ≤10 rows) | Baileys falls back to numbered text | Implemented & Verified |
| Location & Location Request | `type: "location"`, `interactive.type: "location_request_message"` | Requires active 24h window | **Implementing** (`saas/whatsapp/interactive.mjs`) |
| WhatsApp Flows | `interactive.type: "flow"` | Requires published Flow ID in Meta Business Manager + active window | **Implementing** (payload builder & validation) |
| Product / Catalog Messages | `interactive.type: "product"` / `"product_list"` | Requires linked Meta Commerce Catalog ID | **Implementing** (payload builder & validation) |
| Bulk Unsolicited Messaging | N/A | Opt-in & approved templates required; Meta enforces tier/quality caps | **Blocked by Policy** |

## 4. LinkedIn Developer Platform

| Feature | Endpoint | Required Scopes | Limitations | Content OS Status |
|---|---|---|---|---|
| OAuth 2.0 + PKCE (`S256`) | `/oauth/v2/authorization`, `/oauth/v2/accessToken`, `/v2/userinfo` | `openid`, `profile`, `email` | Standard app approval | Implemented & Verified (mocked) |
| Text, Image, MultiImage (2–20), Video, Document, Article | `POST /rest/posts` (`LinkedIn-Version: 202601`, `X-Restli-Protocol-Version: 2.0.0`) | `w_member_social` / `w_organization_social` | MultiImage is **organic-only**; Documents ≤100 MB / 300 pages | Implemented & Verified (mocked) |
| **Polls** | `POST /rest/posts` (`content.poll`) | `w_member_social` / `w_organization_social` | **Organic-only**, 2–4 options, duration `ONE_DAY` / `THREE_DAYS` / `SEVEN_DAYS` / `FOURTEEN_DAYS`, immutable after creation | **Implementing** |
| Native Image Carousels | Ads/Marketing Carousel API | Ad-account scopes | **Sponsored-only** (use PDF Document upload for organic carousels) | Documented limitation |
| Organization Analytics & Follower Stats | `/rest/organizationalEntityShareStatistics`, `/rest/organizationalEntityFollowerStatistics` | `r_organization_social`, `rw_organization_admin` | Community Management API approval required | Implemented & Verified (mocked) |
| Best-Time Suggestions & Post Comparison | Derived strictly from workspace snapshots & published timestamps | Internal | Requires historical snapshots; otherwise returns honest insufficient-data notice | **Implementing** |
| Comments Read/Reply & Webhooks | `/rest/socialActions/{urn}/comments`, `/webhooks/linkedin` (`X-LI-Signature`) | `r_organization_social`, `w_organization_social`, `rw_organization_admin` | Public posts only for webhook notifications | Implemented & Verified (mocked) |
| Automated DMs & Connection Requests | N/A | N/A | Not exposed by public/Community Management APIs | **Unsupported (Blocked)** |
