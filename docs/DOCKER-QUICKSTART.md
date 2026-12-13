# Content OS Docker preview 0.1

## Install

1. Install and start Docker with Compose support (Docker Desktop on Windows
   or macOS, or Docker Engine on Linux).
2. Download the validated release bundle and extract the entire ZIP.
3. On Windows double-click `start-content-os.cmd`. On Linux/macOS run
   `sh start-content-os.sh` from the extracted folder.

Open http://127.0.0.1:4517. The launcher imports the included compressed image,
starts the workspace, and checks container health. No registry credentials,
Node.js, separate database, or WSL tuning is needed.

If your account has access to the published registry image, you can instead
use the Compose file alone with `docker compose up -d --wait`.

## Data and shutdown

A named Docker volume stores the workspace's drafts, media, planning data
and backups. Stop with `docker compose stop`; restart using the launcher or
`docker compose up -d --pull never`. Do not run `down -v` unless you intend
to erase your workspace. Export or back up your content before upgrades.

## Release scope

This is a local, single-user **planning preview**, not the complete publishing
product. External AI, host service management, account connections, live
sending and publishing are disabled. Postiz and OpenWA are not included in
this image. Keep the published port bound to loopback. No Docker socket or
host folder is mounted.

The image is currently built for Linux amd64 (including typical Windows x64
Docker environments). ARM64 and native macOS/Windows launchers require separate
validation. macOS Apple Silicon may require emulation; this is not yet tested.
GitHub Actions artifacts expire, may require GitHub sign-in, and are not
a permanent public download channel. Registry visibility is not assumed.
The downloadable archive avoids registry access after download.

Verified cloud installation: run 49077531670, 32.94 MiB sampled workspace
container memory, 231467079 image bytes. These exclude Docker/host overhead.
