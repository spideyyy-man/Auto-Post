# Content OS integrated release candidate

This package includes the workspace, our pinned custom Postiz Lite image
(full UI profile, cloud smoke test passed), PostgreSQL, Redis, Temporal, and
OpenWA 5.13.0. All are part of the same Compose project. Docker with Compose
is the prerequisite.

After an accepted image bundle is available, extract the entire download
and run start-content-os.cmd (Windows) or sh start-content-os.sh (Linux).
The launcher imports images, generates per-installation credentials only
on first launch, and starts the services. Dedicated volumes retain the
workspace, database, uploads, queue data and WhatsApp session files.

Local addresses: Content OS 4517; Postiz Lite 4017; OpenWA 8080.
Only loopback ports are published. Infrastructure ports are not exposed.
Do not share the .env file or session files. Never use down -v to stop
the product unless you intend to erase its data.

This is an integration candidate. The workspace does not yet dispatch
live posts or WhatsApp messages. Cloud run 49093558523 verified the full Postiz UI, real synthetic channel discovery, OpenWA unlinked startup and workspace health. Account onboarding, archive installation and linked-session recovery still require validation. Linking accounts and live publishing are not covered by
automated cloud smoke tests. OpenWA 5.13.0 and Chromium are installed in the image at build time. Registry access is required to produce the bundle, not to import it. Account pairing may require internet access.

## Connecting accounts

1. Open Content OS > Connections, then Open Postiz Lite.
2. Create or sign in to the local Postiz account. Add each supported social
   account inside Postiz using its official provider authorization.
3. Copy the Postiz workspace API key into Content OS's password-style field
   and select Verify & connect. An invalid replacement does not overwrite
   a valid connection. The key is stored locally (private file permissions)
   and not returned to the UI or included in normal workspace backups.
4. For WhatsApp, open the local OpenWA dashboard and use the linked-device
   QR flow. Do not share session data or QR images.

Multiple channels inside one Postiz organization are supported. Separate organizations and hosted multi-user login are not implemented. Two isolated OpenWA account slots are available as a candidate; linked-session behavior is not yet validated. Direct desktop YouTube OAuth remains read-only and is
not available inside the Docker preview.

Some providers require your own developer app and approved redirect URI.
The packaged Compose file supports optional per-provider settings in the
locally generated .env: LINKEDIN_CLIENT_ID/SECRET, X_API_KEY/SECRET,
FACEBOOK_APP_ID/SECRET, INSTAGRAM_APP_ID/SECRET, THREADS_APP_ID/SECRET,
YOUTUBE_CLIENT_ID/SECRET, TIKTOK_CLIENT_ID/SECRET, PINTEREST_CLIENT_ID/SECRET,
REDDIT_CLIENT_ID/SECRET, and supported Discord, Slack, Mastodon and TikTok
Business settings. Use the full variable names listed in compose.yaml and
the provider's own official app configuration instructions; some providers
require review or a public HTTPS callback. Do not enter developer credentials
into chat or commit .env. Recreate the Postiz service after changing its
environment, without deleting volumes. Actual provider authorization is
not yet validated.

## Optional second WhatsApp account
Fresh installations generate a separate key for the second session. Run
`start-second-account.cmd` or `sh start-second-account.sh` after the main launcher.
The second account uses port 8081 and a separate persistent session volume.
For installations created before this change, make a private backup of .env
and append WA_SECOND_API_KEY with a newly generated independent random 32-byte
hex value using a trusted local secret generator. Never replace existing keys.
Restart/recreate the workspace via the second-account launcher. The workflow
canvas supports per-account rules and simulations; live event delivery and
automatic reply execution are intentionally not enabled yet.
