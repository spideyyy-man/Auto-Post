# WhatsApp service

Self-hosted sender built on [Baileys](https://github.com/WhiskeySockets/Baileys) (npm `baileys`, pinned 7.3.0). Baileys is unofficial and not affiliated with WhatsApp: the linked number can be restricted or banned. Use a number you can afford to lose, and message only people who expect it.

The full start (`start.cmd` or `start.sh`) runs it for the app. It stays unlinked until you accept the risk in Settings and scan the QR code.

| Variable | Default | Meaning |
| - | - | - |
| `WA_TOKEN` | required | Bearer token, 32+ characters |
| `WA_HOST` | `127.0.0.1` | Bind address. Anything else needs a private network or a TLS proxy in front |
| `WA_PORT` | `3021` | Port |
| `WA_DATA_DIR` | `./sessions` | Session keys and send records. Secret; keep outside version control |

## API

Every request needs `Authorization: Bearer <token>`.

- `GET /status`, `POST /link`, `POST /unlink`, `GET /groups`
- `POST /inbox` with `{"action":"view"}`; the actions are at the end of `inbox.mjs` (chats, sending, automations, trying one out)
- `POST /send` with `Idempotency-Key: <8-100 characters>` and body `{"to":"<digits, group id or self>","text":"..."}`

The send `state` is `accepted`, `blocked` (nothing sent) or `uncertain` (check the chat; the same key is never sent again). Limits per hour are 5 messages per recipient and 20 in total. People who wrote in the last day have their own: 60 each and 300 in total. Automatic replies stop after 12 in ten minutes in one chat. Run one instance per session folder.

Automations support keyword, first-message, any-message, every-message and away-hours triggers. Inactivity follow-ups can be scheduled 5 minutes to 7 days after the latest incoming message; a new message resets the timer. Pending follow-ups are persisted across restarts and are cancelled by STOP, a manual reply or a handoff. They run while the WhatsApp service is running.
