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
- `POST /send` with `Idempotency-Key: <8-100 characters>` and body `{"to":"<digits, group id or self>","text":"..."}`

The send `state` is `accepted`, `blocked` (nothing sent) or `uncertain` (check the chat; the same key is never sent again). Limits are 5 messages per recipient and 20 in total per hour. Run one instance per session folder.
