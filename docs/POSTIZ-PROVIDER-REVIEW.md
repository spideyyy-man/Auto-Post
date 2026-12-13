# Postiz Lite provider integration review

Source reviewed: spideyyy-man/postiz-lite-build, branch lite-v4-infra-bench.
This describes the checked source, not a claim that real OAuth or publishing has passed.

## Keep Postiz as the execution engine
- The authenticated integrations controller generates provider authorization URLs,
  manages the OAuth state and verifier, and supports reconnect/page-selection.
- Integration listing is organization-scoped and includes provider identifier,
  channel identity, disabled and refresh-needed states.
- The posts controller validates provider content and settings on the server,
  maps the requested draft/schedule type, and persists through the posts service.
- Date updates distinguish editing from explicitly scheduling; do not requeue
  a published post by changing its date.
- The authenticated analytics controller supports integration, channel-post,
  and individual-post analytics. Do not assume its session-authenticated
  routes are available through the public API key.
- Content OS currently uses the verified public integration discovery API.
  Validate the exact public OpenAPI contract in the packaged instance before
  implementing writes or analytics imports. Do not scrape login cookies or
  duplicate OAuth token management.

## Provider-specific behavior found in source

| Provider | Native handling |
| --- | --- |
| YouTube | OAuth upload and analytics scopes; video title, privacy type, tags, thumbnail, AI disclosure; resumable chunk upload and receipt recovery |
| LinkedIn | OAuth scope check and refresh; image/video/document upload, media processing checks, durable pending state, carousel constraints |
| Instagram | Meta OAuth and refresh; post/story selection, trial reel and AI disclosure settings; media processing and analytics |
| Facebook | Meta OAuth and refresh; story and title settings, AI disclosure, pending publication and analytics |
| Threads | OAuth and refresh; AI disclosure settings, pending publication and analytics |
| X | Provider-specific auth, maximum four images or one video in normal posts, article mode, media handling and analytics |

Source files:
- apps/backend/src/api/routes/integrations.controller.ts
- apps/backend/src/api/routes/posts.controller.ts
- apps/backend/src/api/routes/analytics.controller.ts
- libraries/nestjs-libraries/src/integrations/social/{youtube,linkedin,instagram,facebook,threads,x}.provider.ts

## UI decision
Use the native Postiz interface for provider-specific settings and OAuth until
the supported public API contract is verified. Content OS owns the library,
planning, approval, and local analysis. The next adapter should map an exact
approved draft to the real integration ID, validate with Postiz, upload media
once, and read back the remote schedule or post identifier. An uncertain
outcome must require reconciliation, not an automatic duplicate submission.

WhatsApp rules are a separate, optional exact-match local simulation. Live
incoming-event handling and automatic sending are not enabled in this release.
