# Install on your own computer

Everything runs on your computer and is reachable only from it. You connect your own platform accounts.

## Standalone app (Windows)

Run `Content-OS-Setup-<version>.exe` (built by the "Desktop app" GitHub Actions workflow). No Docker or Node. It adds Desktop and Start menu icons and includes direct posting, workflows and WhatsApp, not Postiz. Closing the window keeps it running by the clock; right-click the icon there to quit or to start it when you sign in. Data is in `%APPDATA%\Content OS`, separate from the `data` folder: move your work with Download backup and Restore (pictures and video are not in the backup). The installer is not code-signed, so Windows shows a warning. A Microsoft Store version has none: see [store.md](store.md).

## Two ways to start

| | Full | App only |
| - | - | - |
| Needs | Docker Desktop (Windows, macOS) or Docker Engine with Compose (Linux) | Node 22 or newer |
| Memory | about 4 GB for Docker, 8 GB in the computer | small |
| Disk and download | several GB | none beyond the files |
| Windows | `start.cmd`, stop with `stop.cmd` | `start-local.cmd` |
| macOS, Linux | `sh start.sh`, stop with `sh stop.sh` | `sh start-local.sh` |
| You get | the app, Postiz, WhatsApp | the app and direct posting |

**One icon (Windows):** run `create-shortcut.cmd` once. The Content OS icon on your Desktop then starts Docker Desktop and everything else and opens the app. If less than 4 GB of memory is free, or Docker cannot run, it opens the app alone, without Postiz and WhatsApp.

The app is at http://127.0.0.1:4600 and Postiz at http://localhost:4007. The first full start takes 10 minutes or more.

The first start writes random passwords to `docker/local/.env`. Keep that file: the databases only open with it. It is not in git. Stopping keeps your data. `docker compose down -v` in `docker/local` erases the databases, uploads and the WhatsApp session.

## Connect Postiz to the app

1. Open http://localhost:4007 and create your account. This account lives on your computer.
2. In Postiz, add your channels (see below for what each platform needs first).
3. In Postiz: Settings, Developers, Public API. Copy the API key.
4. In the app: Settings, Postiz. Paste the key, then choose a channel for each account.
5. Approve a plan, then press **Send to Postiz**. Nothing is sent without that click.

Postiz publishes at the planned time only while the computer and the stack are running. A change made later in the app does not reach Postiz: change or delete the post there.

## What each platform needs

Most platforms require your own developer app. Create it, set its redirect address to `http://localhost:4007/integrations/social/<name>`, put its keys in `docker/local/providers.env`, then run the start script again. Follow the platform's page in the [Postiz provider docs](https://docs.postiz.com/self-host/providers/overview); platform rules change often.

"Public" below means an HTTPS address reachable from the internet. This install has none.

| Platform (`<name>`) | Keys in providers.env | What to expect on this computer only |
| - | - | - |
| LinkedIn (`linkedin`, `linkedin-page`) | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | The app needs LinkedIn's products and scopes, including the Advertising API request form. Pages need a verified app. |
| X (`x`) | `X_API_KEY`, `X_API_SECRET` | If X refuses the http address, Postiz documents a redirect helper. X's API has its own prices and limits. |
| YouTube (`youtube`) | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Google Cloud project with the YouTube APIs; add yourself as a test user. Google may keep uploads from unreviewed projects private. The app sends the content's name as the title, as public. |
| Facebook (`facebook`) | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Meta app; review and business verification for use beyond your own roles. Pictures and video need a public media address. |
| Instagram (`instagram`) | `FACEBOOK_APP_ID`/`SECRET`, or `INSTAGRAM_APP_ID`/`SECRET` for the standalone flow | Business or creator account. **Every post needs media at a public address, so publishing does not work from this install.** |
| Threads (`threads`) | `THREADS_APP_ID`, `THREADS_APP_SECRET` | Add yourself as a tester. Text only; media needs a public address. |
| TikTok (`tiktok`) | `TIKTOK_CLIENT_ID`, `TIKTOK_CLIENT_SECRET` | **Needs public HTTPS for sign-in and media, so it does not work from this install.** Unaudited apps can post privately only. |
| Pinterest (`pinterest`) | `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET` | The app waits for Pinterest's approval. Pins need media at a public address. |
| Reddit (`reddit`) | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | Create the app at reddit.com/prefs/apps. Reddit may require approval for API access. |
| Discord (`discord`) | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN_ID` | Simpler: the app's own direct posting with a webhook. |
| Slack (`slack`) | `SLACK_ID`, `SLACK_SECRET`, `SLACK_SIGNING_SECRET` | Text only; media needs a public address. |
| Mastodon (`mastodon`) | `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET` | Simpler: the app's own direct posting with an access token. |
| Telegram | `TELEGRAM_TOKEN`, `TELEGRAM_BOT_NAME` | Simpler: the app's own direct posting. |
| Bluesky | none | Handle and app password. Simpler through the app's direct posting. |

To use a platform that needs a public address, Postiz has to be hosted with its own domain or public media storage. That is outside this local setup.

## WhatsApp

Off until you link it in Settings, WhatsApp, after accepting the warning. It uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial connection that WhatsApp has not approved: **the number can be restricted or banned.** Use a number you can afford to lose.

It can remind your own number about approvals and due posts (if you switch that on), and send one post as text to one group or number when you click and confirm. A workflow message step can also be set to send to your own number. The WhatsApp page also has your one-to-one chats and automatic replies for people who write first (off until you switch them on; see [features](features.md)). There is no bulk messaging, and messages to people who have not written are limited to 20 an hour. Unlink it in the app or in WhatsApp's linked devices.

## Licences

The full start downloads and runs the unmodified [Postiz](https://github.com/gitroomhq/postiz-app) image, which is licensed under AGPL-3.0. If you change Postiz and let others use it over a network, the AGPL requires you to offer them your source. Temporal, PostgreSQL, Redis and Baileys keep their own licences.

## If something fails

- "Docker has only ... MB": give Docker more memory, or start the app alone.
- See what is wrong: `docker compose ps` and `docker compose logs postiz` inside `docker/local`. Logs can hold private details; check before sharing.
- A port is busy: the full start uses 4600 and 4007. Close the app-only window before starting the full one.
