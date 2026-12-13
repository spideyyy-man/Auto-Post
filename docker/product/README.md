# Content OS integrated release candidate

This package includes the workspace, our pinned custom Postiz Lite image
(full UI profile, pending acceptance), PostgreSQL, Redis, Temporal, and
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
live posts or WhatsApp messages. The full Postiz UI, account onboarding,
OpenWA unlinked startup, package download and installation must be
validated. Linking accounts and live publishing are not covered by
automated cloud smoke tests. Registry access may be required to produce
the bundle, and the first OpenWA start may retrieve its pinned npm release.
