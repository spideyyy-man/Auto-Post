// AES-256-GCM credential encryption, constant-time comparisons, and Meta webhook signature verification.
// No Baileys import and never includes keys or plaintext in thrown errors.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const sha256Hex = value => crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');

export function safeEqualStrings(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Verifies X-Hub-Signature-256: "sha256=<hex>" against raw request bytes.
export function verifyMetaSignature(rawBodyBuffer, signatureHeader, appSecret) {
  if (!appSecret || typeof appSecret !== 'string') return false;
  if (typeof signatureHeader !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(signatureHeader.trim())) return false;
  const body = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer : Buffer.from(rawBodyBuffer ?? '');
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', appSecret).update(body).digest('hex'), 'utf8');
  const received = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

function resolveMasterKey(dataDir, env) {
  const fromEnv = typeof env?.WA_MASTER_KEY === 'string' ? env.WA_MASTER_KEY.trim() : '';
  if (fromEnv) {
    if (/^[0-9a-f]{64}$/i.test(fromEnv)) return Buffer.from(fromEnv, 'hex');
    return crypto.createHash('sha256').update(fromEnv, 'utf8').digest();
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const cosVault = globalThis.cosVault;
  if (cosVault && typeof cosVault.seal === 'function' && typeof cosVault.open === 'function') {
    const sealedFile = path.join(dataDir, 'master.key.json');
    if (fs.existsSync(sealedFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(sealedFile, 'utf8'));
        const hex = cosVault.open(parsed.sealed);
        if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
      } catch {
        throw Error('WhatsApp credential master key could not be decrypted on this device.');
      }
    }
    const generated = crypto.randomBytes(32);
    const tmp = sealedFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ sealed: cosVault.seal(generated.toString('hex')) }), { mode: 0o600 });
    fs.renameSync(tmp, sealedFile);
    return generated;
  }
  const keyFile = path.join(dataDir, 'master.key');
  if (fs.existsSync(keyFile)) {
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    throw Error('WhatsApp master key file is invalid.');
  }
  const generated = crypto.randomBytes(32);
  const tmp = keyFile + '.tmp';
  fs.writeFileSync(tmp, generated.toString('hex'), { mode: 0o600 });
  fs.renameSync(tmp, keyFile);
  return generated;
}

export function createVault(dataDir, env = process.env) {
  const key = resolveMasterKey(dataDir, env);

  function encryptJson(obj) {
    if (obj === null || obj === undefined) return '';
    const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['v1', iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
  }

  function decryptJson(sealed, fallback = {}) {
    if (!sealed) return fallback;
    if (typeof sealed !== 'string') return fallback;
    const parts = sealed.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') throw Error('Unsupported encrypted credential format.');
    try {
      const iv = Buffer.from(parts[1], 'base64');
      const tag = Buffer.from(parts[2], 'base64');
      const ct = Buffer.from(parts[3], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      return JSON.parse(plaintext);
    } catch {
      throw Error('Stored provider credentials could not be decrypted.');
    }
  }

  return { encryptJson, decryptJson };
}
