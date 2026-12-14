# Content OS — Native Windows workspace preview

This is the first compatibility milestone, NOT a complete replacement for the integrated Docker product.

- Windows x64; no Docker, WSL, npm or separate Node.js installation required.
- Extract the entire archive into a new writable folder and double-click start-content-os.cmd.
- The dashboard opens at http://127.0.0.1:4517/. Keep the console open while using it. Close the console or press Ctrl+C to stop.
- Local drafts, planning, platform analysis and WhatsApp workflow simulation use SQLite in this folder. Back up the folder before upgrading. Never overwrite another installation.
- Postiz Lite, PostgreSQL, Redis, Temporal and live OpenWA services are not bundled yet. Real authorization, automatic messaging and publishing are disabled. Optional document extraction may require Python.
- This preview does not discover or migrate any previous installations. No credentials or personal data are included.

The full Docker edition remains separate and unchanged. The package includes the Windows Node.js runtime and its license; SHA256SUMS.txt records the packaged files. This development preview is unsigned.
