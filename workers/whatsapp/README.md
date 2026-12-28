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
- `POST /inbox` with `{"action":"view"}`; the actions are at the end of `inbox.mjs` (chats, customer tags, sending, conditional automations, follow-ups, trying one out)
- `GET /agency/overview`, `GET /accounts`, `POST /accounts`, `POST /accounts/update`, `POST /accounts/delete`, `POST /accounts/connect`, `POST /accounts/disconnect`
- `GET /accounts/tags`, `POST /accounts/tags/create`, `POST /accounts/tags/update`, `POST /accounts/tags/delete`
- `GET /accounts/followups`, `POST /accounts/followups/cancel`, `GET /accounts/executions`
- `GET /wallet`, `POST /wallet/topup`, `POST /wallet/basis`, `POST /wallet/allocation`, `POST /wallet/reallocate`, `POST /wallet/pricing`, `GET /activity`
- `GET/POST /webhooks/meta/:accountId` (public HMAC-verified Meta Cloud API webhook endpoint)
- `POST /send` with `Idempotency-Key: <8-100 characters>` and body `{"to":"<digits, group id or self>","text":"..."}`

The send `state` is `accepted`, `blocked` (nothing sent) or `uncertain` (check the chat; the same key is never sent again). Limits per hour are 5 messages per recipient and 20 in total. People who wrote in the last day have their own: 60 each and 300 in total. Automatic replies stop after 12 in ten minutes in one chat.

## Multi-Account Automations, Tags & Follow-Ups

Each account owns its own isolated chats, customer tag catalog (`customer_tags` / `chat_tags`), workflows, execution trace history (`automation_executions`), and persistent follow-up queue (`inactivity_followups`) inside `agency.sqlite` (schema v2). Conditional automation steps support compound AND/OR rules (up to 2 nesting levels) across saved answers, customer attributes, tags, and message content. Multi-stage inactivity follow-ups (5 minutes to 7 days, up to 5 strictly increasing stages) survive restarts, recover interrupted `processing` rows on startup, enforce the shared agency credit wallet and Meta 24-hour window policy, and cancel automatically on customer reply, STOP, manual takeover, pause, or workflow disable/delete.
