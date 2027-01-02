// Production standalone HTTP server for Content OS multi-tenant SaaS.
// Mounts createCloudPreview (frontend + Content OS workspace APIs) + createSaasApp (multi-tenant WhatsApp SaaS).
import http from 'node:http';
import { createCloudPreview } from '../scripts/studio-cloud-preview.mjs';
import { createSaasApp } from './service.mjs';
import { createSaasRouter } from './router.mjs';

const port = Number(process.env.PORT || 4600);
const host = process.env.HOST || '0.0.0.0';
const {
  SUPABASE_URL: url = '',
  COS_PREVIEW_WRITE_CAPABILITY: writeCapability = '',
  SUPABASE_PUBLISHABLE_KEY: publishableKey = ''
} = process.env;

const saas = await createSaasApp({
  env: process.env,
  dataDir: process.env.SAAS_DATA_DIR || null,
  runMigrations: process.env.SAAS_AUTO_MIGRATE === '1'
});
const saasRoute = createSaasRouter(saas);

const cloudPreview = (url && writeCapability && publishableKey)
  ? createCloudPreview({ url, writeCapability, publishableKey, env: process.env, saasRouter: saasRoute })
  : null;

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(`http://${req.headers.host || '127.0.0.1'}${req.url || '/'}`, {
      method: req.method,
      headers: req.headers,
      body: chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined
    });
    const saasRes = await saasRoute(request);
    const response = saasRes || (cloudPreview ? await cloudPreview(request) : new Response('Preview backend not configured', { status: 503 }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
      const reader = response.body.getReader();
      req.on('close', () => reader.cancel().catch(() => {}));
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
      return;
    }
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    console.error('Server error:', err.message);
    if (!res.headersSent) res.writeHead(500);
    res.end('Internal server error');
  }
});

server.listen(port, host, () => {
  console.log(`Content OS SaaS listening on http://${host}:${port} (db=${saas.db.dialect}, queue=${saas.queue.backend})`);
});

const stop = async () => {
  server.close();
  await saas.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
