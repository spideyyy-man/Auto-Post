// Workspace-isolated object storage: S3-compatible (AWS SigV4 via pure node:crypto + fetch)
// with a local filesystem fallback for desktop/test environments.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fail, sha256Hex } from '../security.mjs';

const hmac = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest();
const encodeS3Key = key => key.split('/').map(seg => encodeURIComponent(seg)).join('/');

function assertSafeKey(workspaceId, key) {
  const ws = String(workspaceId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!ws) fail('Invalid workspace storage scope.');
  const clean = String(key || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) fail('Invalid storage object key.');
  const prefix = `ws/${ws}/`;
  return clean.startsWith(prefix) ? clean : prefix + clean;
}

export function createObjectStore({ env = process.env, dataDir = null, fetcher = fetch } = {}) {
  const endpoint = String(env?.S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = String(env?.S3_BUCKET || '').trim();
  const region = String(env?.S3_REGION || 'us-east-1').trim();
  const accessKey = String(env?.S3_ACCESS_KEY_ID || '').trim();
  const secretKey = String(env?.S3_SECRET_ACCESS_KEY || '').trim();
  const useS3 = Boolean(endpoint && bucket && accessKey && secretKey);

  const memStore = new Map();
  const localRoot = dataDir ? path.join(dataDir, 'objects') : null;
  if (!useS3 && localRoot) fs.mkdirSync(localRoot, { recursive: true, mode: 0o700 });

  function signHeaders({ method, s3Key, contentType = '', payloadHash }) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const url = new URL(`${endpoint}/${bucket}/${encodeS3Key(s3Key)}`);
    const host = url.host;
    const headers = {
      host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      ...(contentType ? { 'content-type': contentType } : {})
    };
    const sorted = Object.keys(headers).sort();
    const canonicalHeaders = sorted.map(k => `${k}:${headers[k]}\n`).join('');
    const signedHeaders = sorted.join(';');
    const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
    const kDate = hmac('AWS4' + secretKey, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
    return {
      url: url.href,
      headers: {
        ...headers,
        authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
      }
    };
  }

  async function putObject(workspaceId, relKey, bytes, contentType = 'application/octet-stream') {
    const key = assertSafeKey(workspaceId, relKey);
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (useS3) {
      const payloadHash = sha256Hex(buf);
      const { url, headers } = signHeaders({ method: 'PUT', s3Key: key, contentType, payloadHash });
      const res = await fetcher(url, { method: 'PUT', headers, body: buf, signal: AbortSignal.timeout(30000) });
      if (!res.ok) fail(`Object storage upload failed (HTTP ${res.status}).`, 502);
      return { key, size: buf.length, backend: 's3' };
    }
    if (localRoot) {
      const target = path.resolve(localRoot, key);
      if (!target.startsWith(path.resolve(localRoot) + path.sep)) fail('Invalid storage path.');
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, buf, { mode: 0o600 });
      return { key, size: buf.length, backend: 'local' };
    }
    memStore.set(key, { bytes: Buffer.from(buf), contentType });
    return { key, size: buf.length, backend: 'memory' };
  }

  async function getObject(workspaceId, relKey) {
    const key = assertSafeKey(workspaceId, relKey);
    if (useS3) {
      const { url, headers } = signHeaders({ method: 'GET', s3Key: key, payloadHash: sha256Hex('') });
      const res = await fetcher(url, { method: 'GET', headers, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (!res.ok) fail(`Object storage read failed (HTTP ${res.status}).`, 502);
      return Buffer.from(await res.arrayBuffer());
    }
    if (localRoot) {
      const target = path.resolve(localRoot, key);
      if (!target.startsWith(path.resolve(localRoot) + path.sep)) fail('Invalid storage path.');
      if (!fs.existsSync(target)) return null;
      return fs.readFileSync(target);
    }
    const item = memStore.get(key);
    return item ? Buffer.from(item.bytes) : null;
  }

  async function deleteObject(workspaceId, relKey) {
    const key = assertSafeKey(workspaceId, relKey);
    if (useS3) {
      const { url, headers } = signHeaders({ method: 'DELETE', s3Key: key, payloadHash: sha256Hex('') });
      await fetcher(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) }).catch(() => {});
      return true;
    }
    if (localRoot) {
      const target = path.resolve(localRoot, key);
      if (target.startsWith(path.resolve(localRoot) + path.sep)) fs.rmSync(target, { force: true });
      return true;
    }
    memStore.delete(key);
    return true;
  }

  return {
    backend: useS3 ? 's3' : localRoot ? 'local' : 'memory',
    putObject,
    getObject,
    deleteObject
  };
}
