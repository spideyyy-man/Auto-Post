// Security primitives for multi-tenant Content OS SaaS:
// versioned AES-256-GCM vault with key rotation, HMAC-SHA256 verification, SSRF guard,
// sliding-window rate limiting, upload magic-byte validation, secret redaction, secure headers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isBlockedPrivateHost } from '../workers/whatsapp/conditions.mjs';

export const fail = (message, code = 400, extra = {}) => {
  throw Object.assign(Error(message), { code, ...extra });
};

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function sha256Buf(value) {
  return crypto.createHash('sha256').update(value).digest();
}

export function safeEqual(a, b) {
  const ab = Buffer.isBuffer(a) ? a : Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.isBuffer(b) ? b : Buffer.from(String(b ?? ''), 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function verifyHmacSha256Hex(rawBody, signatureHex, secret, prefix = '') {
  if (!secret || !signatureHex || typeof signatureHex !== 'string') return false;
  let sig = signatureHex.trim();
  if (prefix) {
    if (!sig.startsWith(prefix)) return false;
    sig = sig.slice(prefix.length);
  }
  if (!/^[a-f0-9]{64}$/i.test(sig)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  return safeEqual(expected, Buffer.from(sig, 'hex'));
}

export function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
  return verifyHmacSha256Hex(rawBody, signatureHeader, appSecret, 'sha256=');
}

// Official Instagram Webhooks use the exact same X-Hub-Signature-256 HMAC-SHA256 contract.
export function verifyInstagramWebhookSignature(rawBody, signatureHeader, appSecret) {
  return verifyHmacSha256Hex(rawBody, signatureHeader, appSecret, 'sha256=');
}

export function verifyRazorpaySignature(payloadText, signatureHex, secret) {
  return verifyHmacSha256Hex(payloadText, signatureHex, secret, '');
}

// Official LinkedIn Webhook validation (GET ?challengeCode=...) returns lowercase HMAC-SHA256 hex.
export function computeLinkedInChallengeResponse(challengeCode, clientSecret) {
  if (!clientSecret || !challengeCode) return '';
  return crypto.createHmac('sha256', clientSecret).update(String(challengeCode), 'utf8').digest('hex');
}

// Official LinkedIn push notification signature (X-LI-Signature): HMAC-SHA256("hmacsha256=" + rawBody).
export function verifyLinkedInWebhookSignature(rawBody, signatureHeader, clientSecret) {
  if (!clientSecret || !signatureHeader || typeof signatureHeader !== 'string') return false;
  const sig = signatureHeader.trim();
  if (!/^[a-f0-9]{64}$/i.test(sig)) return false;
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const stringToSign = Buffer.concat([Buffer.from('hmacsha256=', 'utf8'), bodyBuf]);
  const expected = crypto.createHmac('sha256', clientSecret).update(stringToSign).digest();
  return safeEqual(expected, Buffer.from(sig, 'hex'));
}

export function assertSafeExternalUrl(rawUrl, { allowLocalhost = false } = {}) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    fail('Enter a valid URL.');
  }
  if (u.username || u.password) fail('URLs must not embed credentials.');
  const isLocal = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol === 'http:' && allowLocalhost && isLocal) return u.href;
  if (u.protocol !== 'https:') fail('External URLs must use HTTPS.');
  if (isBlockedPrivateHost(u.hostname)) fail('External URLs cannot target private or local network addresses.');
  return u.href;
}

function parseKeyHex(raw) {
  const s = String(raw || '').trim();
  if (/^[a-f0-9]{64}$/i.test(s)) return Buffer.from(s, 'hex');
  return null;
}

export function createCredentialVault({ env = process.env, dataDir = null } = {}) {
  const keys = new Map();
  let activeVersion = Number(env?.SAAS_VAULT_ACTIVE_VERSION || 1);
  if (!Number.isInteger(activeVersion) || activeVersion < 1) activeVersion = 1;

  // Support rotated keys via SAAS_SECRETS_KEY_V1, SAAS_SECRETS_KEY_V2, ... or legacy COS_SECRETS_KEY / WA_SECRETS_KEY.
  const primary = parseKeyHex(env?.SAAS_SECRETS_KEY) || parseKeyHex(env?.COS_SECRETS_KEY) || parseKeyHex(env?.WA_SECRETS_KEY);
  if (primary) keys.set(1, primary);
  for (const [k, v] of Object.entries(env || {})) {
    const m = /^SAAS_SECRETS_KEY_V(\d+)$/.exec(k);
    if (!m) continue;
    const buf = parseKeyHex(v);
    if (buf) keys.set(Number(m[1]), buf);
  }
  if (!keys.size) {
    if (dataDir) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const keyFile = path.join(dataDir, '.saas-vault.key');
      if (fs.existsSync(keyFile)) {
        const loaded = parseKeyHex(fs.readFileSync(keyFile, 'utf8'));
        if (loaded) keys.set(1, loaded);
      }
      if (!keys.size) {
        const generated = crypto.randomBytes(32);
        fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
        keys.set(1, generated);
      }
    } else {
      // Ephemeral key for in-memory test instances only.
      keys.set(1, crypto.randomBytes(32));
    }
  }
  if (!keys.has(activeVersion)) activeVersion = Math.max(...keys.keys());

  function encryptJson(obj, version = activeVersion) {
    const key = keys.get(version);
    if (!key) fail(`Vault key version ${version} is not configured.`, 500);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(obj ?? {}), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v${version}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
  }

  function decryptJson(blob, fallback = {}) {
    if (!blob || typeof blob !== 'string') return fallback;
    const parts = blob.split(':');
    if (parts.length !== 4 || !parts[0].startsWith('v')) fail('Invalid encrypted credential envelope.', 500);
    const version = Number(parts[0].slice(1));
    const key = keys.get(version);
    if (!key) fail(`Vault key version ${version} unavailable for decryption.`, 500);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  }

  function needsRotation(keyVersion) {
    return Number(keyVersion || 1) < activeVersion;
  }

  return {
    activeVersion,
    encryptJson,
    decryptJson,
    needsRotation
  };
}

export function createRateLimiter({ max = 120, windowMs = 60_000 } = {}) {
  const hits = new Map();
  let lastPrune = Date.now();
  return function check(key, limit = max, customWindowMs = windowMs) {
    const now = Date.now();
    if (now - lastPrune > customWindowMs) {
      for (const [k, arr] of hits) {
        const fresh = arr.filter(t => t > now - customWindowMs);
        if (fresh.length) hits.set(k, fresh);
        else hits.delete(k);
      }
      lastPrune = now;
    }
    const bucket = (hits.get(key) || []).filter(t => t > now - customWindowMs);
    if (bucket.length >= limit) {
      fail('Too many requests. Please wait a moment and try again.', 429);
    }
    bucket.push(now);
    hits.set(key, bucket);
    return { remaining: Math.max(0, limit - bucket.length) };
  };
}

export function redactSecrets(input, extraSecrets = []) {
  let out = String(input ?? '');
  for (const s of extraSecrets) {
    if (typeof s === 'string' && s.length >= 6) out = out.replaceAll(s, '[redacted]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [redacted]')
    .replace(/(sk-|rzp_(?:live|test)_|EAAG|EAA)[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/[a-f0-9]{64}/gi, m => (m.length === 64 ? '[hash-redacted]' : m));
}

export const ALLOWED_MEDIA_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/3gpp', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]);

export const ALLOWED_KB_MIMES = new Set([
  'text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html', 'application/pdf'
]);

function detectMimeFromBytes(buf, fallbackMime = '') {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  return String(fallbackMime || '').split(';')[0].trim().toLowerCase();
}

export function validateUpload({ name, mimeType, base64Data, kind = 'media' }) {
  const maxBytes = kind === 'kb' ? 5 * 1024 * 1024 : kind === 'asset' ? 25 * 1024 * 1024 : 16 * 1024 * 1024;
  const cleanName = String(name || 'file').replace(/[\\/\x00-\x1f]/g, '').trim().slice(0, 120) || 'file';
  if (typeof base64Data !== 'string' || !base64Data.length) fail('Uploaded file data is required.');
  const bytes = Buffer.from(base64Data, 'base64');
  if (!bytes.length) fail('Uploaded file is empty.');
  if (bytes.length > maxBytes) fail(`File exceeds the maximum size (${Math.round(maxBytes / (1024 * 1024))} MB).`, 413);
  const ext = path.extname(cleanName).toLowerCase();
  const extMime = {
    '.md': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json',
    '.html': 'text/html', '.htm': 'text/html', '.pdf': 'application/pdf',
    '.doc': 'application/msword', '.ppt': 'application/vnd.ms-powerpoint',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  }[ext] || '';
  const detected = detectMimeFromBytes(bytes, mimeType || extMime);
  const allowed = kind === 'kb' ? ALLOWED_KB_MIMES : ALLOWED_MEDIA_MIMES;
  if (!allowed.has(detected) && !((kind === 'kb' || kind === 'asset') && extMime && allowed.has(extMime))) {
    fail(`Unsupported file type: ${detected || 'unknown'}.`);
  }
  const finalMime = allowed.has(detected) ? detected : extMime;
  return { name: cleanName, mimeType: finalMime, bytes, checksum: sha256Hex(bytes) };
}

export function secureHeaders(extra = {}) {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    ...extra
  };
}
