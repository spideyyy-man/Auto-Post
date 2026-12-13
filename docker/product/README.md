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
