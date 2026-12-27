# Content OS

Plan, write and schedule social posts, and answer WhatsApp chats, from your own computer. Your plans, drafts and sign-ins are kept on your computer.

## Get it

**Windows:** download `Content-OS-Setup-<version>.exe` from [Releases](https://github.com/spideyyy-man/Auto-Post/releases/latest) and open it. The installer is not signed yet, so Windows shows a warning.

**From the source, with Node 22 or newer:** run `start-local.cmd` (Windows) or `sh start-local.sh` (macOS, Linux), then open http://127.0.0.1:4600.

## Read more

- [Features](docs/features.md): connecting accounts, WhatsApp, automations and planning
- [Install](docs/install.md): every way to run it, also with Postiz
- [Connect Claude](docs/connect-claude.md)
- [Privacy](docs/privacy.md)
- [Microsoft Store version](docs/store.md)

WhatsApp uses an unofficial connection, and WhatsApp can ban numbers linked this way. Use a number you can afford to lose.

## For developers

- `scripts/` the app and its tests, `desktop/` the Windows app, `workers/whatsapp/` the WhatsApp service, `docker/local/` the version with Postiz.
- GitHub Actions runs the tests on every push to `cloud-saas-migration` and builds the Windows installer when the app changes.
