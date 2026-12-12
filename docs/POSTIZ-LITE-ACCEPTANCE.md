# Content OS — Postiz Lite integration acceptance

## Passed cloud evidence (December 2026)

- Auto-Post synthetic acceptance: run 49005521538, commit 698672e946880c750577cb2dfb9636fe2bd051e9.
- Actual optimized Postiz connector: spideyyy-man/postiz-lite-build run 49009891810, job 150746221994.
- Exact connector SHA-256: d820f662fd2dbab469c08f77ba01e1881df0bce2de7cc6d6ce17facd2a7544c1.
- Pinned application image: ghcr.io/spideyyy-man/postiz-lite-build@sha256:6284d27788b500b11fd406ee70a14dff2b1cf4828487c54f6313542c9402b396.

The real application returned the correct disabled synthetic channel for the
authorized organization and excluded another organization's channel. Missing and
invalid keys were rejected. No publishing or external account connection was
performed. All 36 poller observations and restart recovery passed.

## Local activation checklist

1. Confirm the intended local project directories and synchronize only reviewed
   changes. Preserve local edits, backups and databases.
2. Check free memory, disk and Docker availability. Keep the existing 4096 MiB
   host safeguard; the cloud memory figures do not include Windows overhead.
3. Use the isolated Postiz Lite lab, pinned image and candidate overlay. Do not
   start the legacy stack concurrently or expose infrastructure ports.
4. Verify fresh schema and Temporal search attributes before changing runtime
   or schema-ready gates. Never initialize an existing production database
   with the disposable benchmark.
5. Verify the live local API through port 4017. Configure
   POSTIZ_BASE_URL=http://127.0.0.1:4017/api and an authorized local API key
   only after the runtime is verified. Do not transfer the legacy API key
   automatically. Never commit credentials.
6. Verify authorized channel discovery and distinguish enabled channels from
   disabled ones. The dashboard remains offline planning until a separately
   verified publishing adapter is available.
7. Verify OpenWA readiness locally with sending disabled; account linking and
   real sends require explicit user authorization.

## Remaining gaps

Actual social OAuth, production scheduling/publishing, full frontend runtime,
long-duration load, local memory measurement, adaptive worker lifecycle and
live OpenWA integration remain unverified. The headless engine is not a full
Postiz frontend. The local activation gate must remain closed until local
acceptance is complete.

Cloud-first policy: GitHub Actions for synthetic tests and builds; local device
only for real execution. LocalDesktopConnector currently supports demo reads;
use Remote Desktop Commander only for necessary operations it cannot perform.
