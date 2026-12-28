// Wiring only: Baileys runtime + HTTP listener. All multi-account logic lives in manager.mjs.
// Nothing connects to WhatsApp until an account is linked; linked sessions reconnect after a restart.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { downloadContentFromMessage, useSqliteAuthState, makeCacheableSignalKeyStore, jidNormalizedUser } from 'baileys';
import QRCode from 'qrcode';
import { createHandler } from './core.mjs';
import { createManagerHttpHandlers, createWhatsAppManager } from './manager.mjs';

const { WA_TOKEN, WA_HOST = '127.0.0.1', WA_PORT = '3021' } = process.env;
const dir = process.env.WA_DATA_DIR || path.join(import.meta.dirname, 'sessions');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const baileysRuntime = {
  makeWASocket,
  useSqliteAuthState,
  makeCacheableSignalKeyStore,
  downloadContentFromMessage,
  jidNormalizedUser,
  toDataURL: text => QRCode.toDataURL(text, { margin: 2, width: 256 })
};

const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime });
const { routes, send, publicRoutes } = createManagerHttpHandlers(manager);

http.createServer(createHandler({ token: WA_TOKEN, send, routes, publicRoutes }))
  .listen(Number(WA_PORT), WA_HOST, () => console.log('listening on ' + WA_HOST + ':' + WA_PORT));

setInterval(() => {
  Promise.resolve(manager.tick()).catch(e => console.error('WhatsApp tick: ' + e.message));
}, 15000);

process.on('exit', () => {
  try { manager.flushAll(); } catch {}
});

await manager.start();
