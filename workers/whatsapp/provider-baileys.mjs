// Multi-session Baileys provider. No direct Baileys/qrcode import: runtime is injected by server.mjs.
// Each account has its own auth directory, SQLite auth DB, socket, sent store, reconnect timer, and event handlers.
import fs from 'node:fs';
import path from 'node:path';
import { createSender, fileStore } from './core.mjs';

const BACKOFF_MS = [2000, 5000, 10000, 20000, 30000];
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

export function createBaileysProvider({
  runtime,
  resolveDir,
  onIncoming = () => {},
  onContacts = () => {},
  onStatus = () => {},
  onUnlinked = () => {},
  now = Date.now
}) {
  const sessions = new Map();

  function ensureDir(accountId) {
    const dir = resolveDir(accountId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  function pathsOf(accountId) {
    const dir = ensureDir(accountId);
    return {
      dir,
      flag: path.join(dir, 'enabled'),
      database: path.join(dir, 'session.db'),
      sentFile: path.join(dir, 'sent.json')
    };
  }

  function getSession(accountId) {
    let s = sessions.get(accountId);
    if (!s) {
      s = {
        accountId,
        sock: null,
        sender: null,
        knownFn: () => false,
        qr: '',
        status: 'unlinked',
        me: '',
        lastError: '',
        reconnectTimer: null,
        attempts: 0,
        manualStop: false,
        connecting: false
      };
      sessions.set(accountId, s);
    }
    return s;
  }

  function selfJid(s) {
    const raw = s?.sock?.user?.id;
    if (!raw) return '';
    return runtime?.jidNormalizedUser ? runtime.jidNormalizedUser(raw) : String(raw).replace(/:\d+@/, '@');
  }

  function currentStatus(accountId) {
    const s = sessions.get(accountId);
    if (!s) return { status: 'unlinked', qr: '', me: '', lastError: '' };
    const sockStatus = s.sock?.status;
    let status = s.status;
    if (sockStatus === 'open') status = 'open';
    else if (sockStatus === 'connecting' && s.status !== 'reconnecting') status = 'connecting';
    const me = selfJid(s).split('@')[0] || s.me || '';
    return { status, qr: s.qr || '', me, lastError: s.lastError || '' };
  }

  function clearReconnect(s) {
    if (s.reconnectTimer) {
      clearTimeout(s.reconnectTimer);
      s.reconnectTimer = null;
    }
  }

  function emitStatus(s) {
    try {
      onStatus(s.accountId, currentStatus(s.accountId));
    } catch {}
  }

  function ensureSender(s) {
    if (!s.sender) {
      const { sentFile } = pathsOf(s.accountId);
      const view = {
        get status() {
          return s.sock?.status === 'open' ? 'open' : s.status;
        },
        get self() {
          return selfJid(s);
        },
        sendMessage: (...args) => s.sock.sendMessage(...args)
      };
      s.sender = createSender({
        sock: view,
        allowlist: 'any',
        known: to => Boolean(s.knownFn?.(to)),
        store: fileStore(sentFile),
        now
      });
    }
    return s.sender;
  }

  async function forgetFiles(accountId, { keepDir = true } = {}) {
    const { flag, database } = pathsOf(accountId);
    for (const file of [flag, database, database + '-wal', database + '-shm']) {
      fs.rmSync(file, { force: true });
    }
    if (!keepDir) {
      // Only remove non-legacy session files; never delete inbox/history unless explicitly asked by caller.
    }
  }

  function scheduleReconnect(s) {
    if (s.manualStop) return;
    const { flag } = pathsOf(s.accountId);
    if (!fs.existsSync(flag)) return;
    clearReconnect(s);
    const delay = BACKOFF_MS[Math.min(s.attempts, BACKOFF_MS.length - 1)];
    s.attempts++;
    s.status = 'reconnecting';
    emitStatus(s);
    s.reconnectTimer = setTimeout(() => {
      s.reconnectTimer = null;
      connect(s.accountId, { known: s.knownFn }).catch(() => {});
    }, delay);
    if (typeof s.reconnectTimer.unref === 'function') s.reconnectTimer.unref();
  }

  async function connect(accountId, { known } = {}) {
    if (!runtime?.makeWASocket || !runtime?.useSqliteAuthState) {
      throw Object.assign(Error('Baileys runtime is not available on this server.'), { code: 503 });
    }
    const s = getSession(accountId);
    if (typeof known === 'function') s.knownFn = known;
    s.manualStop = false;
    clearReconnect(s);
    const { flag, database } = pathsOf(accountId);
    fs.writeFileSync(flag, '', { mode: 0o600 });

    if (!s.sock) {
      const { state, saveCreds } = await runtime.useSqliteAuthState({ dbPath: database });
      const keys = runtime.makeCacheableSignalKeyStore ? runtime.makeCacheableSignalKeyStore(state.keys) : state.keys;
      const sock = runtime.makeWASocket({ auth: { creds: state.creds, keys }, autoConnect: false });
      s.sock = sock;
      s.status = 'connecting';
      emitStatus(s);

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('messages.upsert', ({ messages, type }) => {
        for (const m of messages ?? []) {
          Promise.resolve().then(() => onIncoming(accountId, m, type === 'notify', true)).catch(() => {});
        }
      });
      sock.ev.on('messaging-history.set', ({ contacts, messages }) => {
        Promise.resolve().then(async () => {
          onContacts(accountId, contacts ?? []);
          for (const m of messages ?? []) await onIncoming(accountId, m, false, false);
        }).catch(() => {});
      });
      sock.ev.on('contacts.upsert', contacts => {
        Promise.resolve().then(() => onContacts(accountId, contacts ?? [])).catch(() => {});
      });
      sock.ev.on('lid-mapping.update', pair => {
        Promise.resolve().then(() => onContacts(accountId, [{ lid: pair?.lid, phoneNumber: pair?.pn }])).catch(() => {});
      });
      sock.ev.on('connection.update', async update => {
        if (s.sock !== sock) return;
        if (update.qr) {
          s.qr = runtime.toDataURL ? await runtime.toDataURL(update.qr).catch(() => '') : String(update.qr);
          s.status = 'connecting';
          emitStatus(s);
        }
        if (update.connection === 'open') {
          s.attempts = 0;
          s.qr = '';
          s.status = 'open';
          s.me = selfJid(s).split('@')[0] || s.me;
          s.lastError = '';
          emitStatus(s);
        } else if (update.connection === 'connecting') {
          s.status = s.attempts > 0 ? 'reconnecting' : 'connecting';
          emitStatus(s);
        } else if (update.connection === 'close') {
          s.qr = '';
          const statusCode = update.lastDisconnect?.error?.output?.statusCode;
          if (statusCode === 401) {
            const old = s.sock;
            s.sock = null;
            s.me = '';
            s.status = 'unlinked';
            s.lastError = 'Logged out from WhatsApp on phone.';
            s.attempts = 0;
            clearReconnect(s);
            await old?.destroy?.().catch(() => {});
            await forgetFiles(accountId);
            try { onUnlinked(accountId); } catch {}
            emitStatus(s);
            return;
          }
          if (s.manualStop) {
            s.status = 'disconnected';
            emitStatus(s);
            return;
          }
          s.lastError = update.lastDisconnect?.error?.message
            ? String(update.lastDisconnect.error.message).slice(0, 200)
            : 'Connection closed; reconnecting.';
          // Drop socket reference so reconnect builds a fresh socket with persisted creds.
          const old = s.sock;
          s.sock = null;
          await old?.destroy?.().catch(() => {});
          scheduleReconnect(s);
        }
      });
    }

    ensureSender(s);
    // connect() resolves once QR is scanned / logged in; do not block caller.
    s.connecting = true;
    Promise.resolve(s.sock.connect?.()).catch(() => {
      s.qr = '';
      if (!s.manualStop && s.sock?.status !== 'open') scheduleReconnect(s);
    }).finally(() => {
      s.connecting = false;
    });
    return currentStatus(accountId);
  }

  async function disconnect(accountId, { forgetSession = false } = {}) {
    const s = getSession(accountId);
    s.manualStop = true;
    clearReconnect(s);
    const old = s.sock;
    s.sock = null;
    s.qr = '';
    if (forgetSession && old?.status === 'open') {
      await old.logout?.().catch(() => {});
    }
    await old?.destroy?.().catch(() => {});
    const { flag } = pathsOf(accountId);
    fs.rmSync(flag, { force: true });
    if (forgetSession) {
      await forgetFiles(accountId);
      s.me = '';
      s.status = 'unlinked';
      s.lastError = '';
      try { onUnlinked(accountId); } catch {}
    } else {
      s.status = 'disconnected';
      s.lastError = '';
    }
    emitStatus(s);
    return currentStatus(accountId);
  }

  async function send(accountId, { to, text, key, file, known }) {
    const s = getSession(accountId);
    if (typeof known === 'function') s.knownFn = known;
    const sender = ensureSender(s);
    return sender({ to, text, key, file });
  }

  async function downloadMedia(accountId, media) {
    if (!runtime?.downloadContentFromMessage) {
      throw Object.assign(Error('Media download is not available.'), { code: 503 });
    }
    const chunks = [];
    let size = 0;
    const stream = await runtime.downloadContentFromMessage(
      { url: media.url, directPath: media.directPath, mediaKey: Buffer.from(media.mediaKey, 'base64') },
      media.kind,
      { options: { signal: AbortSignal.timeout(90000) } }
    );
    for await (const chunk of stream) {
      if ((size += chunk.length) > MAX_MEDIA_BYTES) throw Error('Too large.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function groups(accountId) {
    const s = sessions.get(accountId);
    if (!s?.sock || s.sock.status !== 'open') return [];
    const participating = await s.sock.groupFetchAllParticipating();
    return Object.values(participating ?? {}).map(g => ({
      id: g.id,
      name: String(g.subject || g.id).slice(0, 100)
    }));
  }

  async function autoStartIfEnabled(accountId, { known } = {}) {
    const { flag } = pathsOf(accountId);
    if (fs.existsSync(flag)) {
      await connect(accountId, { known });
      return true;
    }
    return false;
  }

  async function destroyAll() {
    for (const s of sessions.values()) {
      s.manualStop = true;
      clearReconnect(s);
      const old = s.sock;
      s.sock = null;
      await old?.destroy?.().catch(() => {});
    }
  }

  function removeSessionState(accountId) {
    const s = sessions.get(accountId);
    if (s) {
      s.manualStop = true;
      clearReconnect(s);
      sessions.delete(accountId);
    }
  }

  return {
    getStatus: currentStatus,
    connect,
    disconnect,
    send,
    downloadMedia,
    groups,
    autoStartIfEnabled,
    destroyAll,
    removeSessionState
  };
}
