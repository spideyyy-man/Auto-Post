# Content OS Docker preview

Goal: download one Compose file, run one command, open the workspace.
No Node installation, manual database setup, WSL tuning, or separate AI
service is required for this offline planning preview. Docker with Compose
is the only prerequisite.

After a preview image has been published and made accessible:

```sh
docker compose up -d
```

Open http://127.0.0.1:4517 in your browser. The named volume retains drafts,
media, planning data and backups. Stop with `docker compose stop`; restart
with `docker compose up -d`. Do not use `down -v` unless you intend to erase
your saved workspace.

This release is a **local single-user planning preview**, not the complete
live publishing product. External AI, host service management, social account
connection, live sending and publishing are disabled. Postiz and OpenWA are
not included in this first image. No Docker socket or host folder is mounted.
Keep the published port bound to loopback; do not expose it on a public server.

The image is initially built and tested in GitHub Actions. Registry
availability, public distribution and cross-platform tests must be verified
before announcing a public release. Users should not need to change their
WSL settings or manually configure database passwords.
