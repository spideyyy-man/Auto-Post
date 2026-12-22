# WhatsApp notification worker

Self-hosted sender built on [Baileys](https://github.com/WhiskeySockets/Baileys) (npm `baileys`, pinned 7.3.0). Baileys is unofficial and not affiliated with WhatsApp: the linked number can be restricted or banned. Use a number you can afford to lose, and message only people who asked for it.

## Run

Requires Node 22.13 or later.

```sh
npm install
WA_TOKEN=<random, 32+ characters> WA_ALLOWLIST=<digits,digits> npm start
```

On first start, scan the QR code from WhatsApp, Settings, Linked devices. No lockfile is committed yet; commit the one `npm install` creates.

| Variable | Default | Meaning |
| - | - | - |
| `WA_TOKEN` | required | Bearer token |
| `WA_ALLOWLIST` | empty | Country code plus number, digits only, comma separated. Empty sends nothing |
| `WA_HOST` | `127.0.0.1` | Bind address. Anything else needs a TLS proxy in front |
| `WA_PORT` | `3021` | Port |
| `WA_DATA_DIR` | `./sessions` | Session keys and send records. Secret; keep outside version control |

## API

`POST /send` with `Authorization: Bearer <token>`, `Idempotency-Key: <8-100 characters>` and body `{"to":"<digits>","text":"..."}`.

The response `state` is `accepted`, `blocked` (nothing sent) or `uncertain` (check the chat; the same key is never sent again). Each recipient is limited to 5 messages per hour. Run one instance per session folder.
