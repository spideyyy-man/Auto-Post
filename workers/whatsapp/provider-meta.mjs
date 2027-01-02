// Official Meta WhatsApp Cloud API provider (Graph API integration).
// Normalizes incoming webhooks and delivery/read statuses into the shared internal inbox format.
// Never logs or returns access tokens or app secrets.
import crypto from 'node:crypto';

const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
const digest = value => crypto.createHash('sha256').update(value).digest();
const reply = (status, state, detail, extra) => ({ status, body: { state, detail, ...extra } });
const sanitizeError = (msg, secret) => {
  let out = String(msg || 'Meta Cloud API request failed.').slice(0, 300);
  if (secret && typeof secret === 'string' && secret.length >= 6) out = out.replaceAll(secret, '[redacted]');
  return out;
};
const digitsOnly = value => String(value ?? '').replace(/\D+/g, '');

export function createMetaCloudProvider({
  fetcher = fetch,
  graphVersion = process.env.WA_META_GRAPH_VERSION || 'v21.0',
  graphBaseUrl = process.env.WA_META_GRAPH_URL || 'https://graph.facebook.com',
  env = process.env,
  now = Date.now,
  pause = ms => new Promise(done => setTimeout(done, ms))
} = {}) {
  const base = String(graphBaseUrl).replace(/\/+$/, '') + '/' + String(graphVersion).replace(/^\/+|\/+$/g, '');

  function getOnboardingConfig(webhookBaseUrl = '') {
    const appId = String(env?.WA_META_APP_ID || '').trim();
    const configId = String(env?.WA_META_CONFIG_ID || '').trim();
    const appSecret = String(env?.WA_META_APP_SECRET || '').trim();
    const webhookUrl = String(env?.WA_META_WEBHOOK_URL || webhookBaseUrl || '').trim();
    const missingRequirements = [];
    if (!appId) missingRequirements.push('WA_META_APP_ID (Meta Developer App ID)');
    if (!configId) missingRequirements.push('WA_META_CONFIG_ID (Embedded Signup Configuration ID)');
    if (!appSecret) missingRequirements.push('WA_META_APP_SECRET (Meta App Secret for webhook HMAC verification)');
    if (!webhookUrl) missingRequirements.push('Public HTTPS webhook URL (WA_META_WEBHOOK_URL)');

    return {
      embeddedSignupReady: Boolean(appId && configId && appSecret),
      appIdConfigured: Boolean(appId),
      configIdConfigured: Boolean(configId),
      appSecretConfigured: Boolean(appSecret),
      webhookUrlConfigured: Boolean(webhookUrl),
      webhookBaseUrl: webhookUrl,
      graphVersion,
      embeddedSignupUrl: (appId && configId)
        ? `https://www.facebook.com/${encodeURIComponent(graphVersion)}/dialog/oauth?client_id=${encodeURIComponent(appId)}&config_id=${encodeURIComponent(configId)}&response_type=code&override_default_response_type=true`
        : '',
      missingRequirements
    };
  }

  async function verifyPhoneNumber({ phoneNumberId, accessToken }) {
    if (!phoneNumberId || !accessToken) {
      return { ok: false, error: 'Phone Number ID and System User Access Token are required.' };
    }
    try {
      const url = `${base}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status`;
      const res = await fetcher(url, {
        method: 'GET',
        signal: AbortSignal.timeout(15000),
        headers: { authorization: 'Bearer ' + accessToken }
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.id) {
        return {
          ok: false,
          error: sanitizeError(json?.error?.message || `Meta returned HTTP ${res.status}.`, accessToken)
        };
      }
      return {
        ok: true,
        phoneNumberId: String(json.id),
        displayPhoneNumber: String(json.display_phone_number || ''),
        phoneNumber: digitsOnly(json.display_phone_number || ''),
        verifiedName: String(json.verified_name || ''),
        qualityRating: String(json.quality_rating || ''),
        codeVerificationStatus: String(json.code_verification_status || '')
      };
    } catch (err) {
      return { ok: false, error: sanitizeError(err?.message || 'Unable to reach Meta Graph API.', accessToken) };
    }
  }

  async function subscribeAppToWaba({ wabaId, accessToken }) {
    if (!wabaId || !accessToken) return { ok: false, error: 'WABA ID and Access Token are required.' };
    try {
      const res = await fetcher(`${base}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { authorization: 'Bearer ' + accessToken, 'content-type': 'application/json' }
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        return { ok: false, error: sanitizeError(json?.error?.message || `Meta returned HTTP ${res.status}.`, accessToken) };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: sanitizeError(err?.message || 'Failed to subscribe app to WABA.', accessToken) };
    }
  }

  async function exchangeEmbeddedSignup({ code, appId, appSecret, wabaId = '', phoneNumberId = '' }) {
    const resolvedAppId = String(appId || env?.WA_META_APP_ID || '').trim();
    const resolvedSecret = String(appSecret || env?.WA_META_APP_SECRET || '').trim();
    if (!code || !resolvedAppId || !resolvedSecret) {
      return {
        ok: false,
        error: 'Embedded Signup requires authorization code, WA_META_APP_ID, and WA_META_APP_SECRET.'
      };
    }
    try {
      const url = `${base}/oauth/access_token?client_id=${encodeURIComponent(resolvedAppId)}&client_secret=${encodeURIComponent(resolvedSecret)}&code=${encodeURIComponent(code)}`;
      const res = await fetcher(url, { method: 'GET', signal: AbortSignal.timeout(15000) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.access_token) {
        return {
          ok: false,
          error: sanitizeError(json?.error?.message || `OAuth exchange failed (HTTP ${res.status}).`, resolvedSecret)
        };
      }
      const accessToken = String(json.access_token);
      let subscribed = false;
      if (wabaId) {
        const sub = await subscribeAppToWaba({ wabaId, accessToken });
        subscribed = sub.ok;
      }
      let verified = null;
      if (phoneNumberId) {
        verified = await verifyPhoneNumber({ phoneNumberId, accessToken });
      }
      return {
        ok: true,
        accessToken,
        wabaId: String(wabaId || ''),
        phoneNumberId: String(phoneNumberId || ''),
        subscribed,
        verified
      };
    } catch (err) {
      return { ok: false, error: sanitizeError(err?.message || 'Embedded Signup exchange failed.', resolvedSecret) };
    }
  }

  async function postJsonWithRetry(url, payload, accessToken) {
    const retryDelays = [200, 600];
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      let res;
      try {
        res = await fetcher(url, {
          method: 'POST',
          signal: AbortSignal.timeout(20000),
          headers: {
            authorization: 'Bearer ' + accessToken,
            'content-type': 'application/json'
          },
          body: JSON.stringify(payload)
        });
      } catch {
        // Network timeout or socket drop: outcome is ambiguous, do NOT retry.
        return { outcome: 'uncertain', status: 502, detail: 'Outcome unknown while contacting Meta Cloud API; check the chat.' };
      }

      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.messages?.[0]?.id) {
        return { outcome: 'accepted', status: 200, messageId: String(json.messages[0].id), raw: json };
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retryDelays.length) {
        await pause(retryDelays[attempt]);
        continue;
      }
      const errMsg = sanitizeError(json?.error?.message || `Meta Cloud API rejected message (HTTP ${res.status}).`, accessToken);
      if (res.status >= 400 && res.status < 500) {
        return { outcome: 'blocked', status: res.status === 429 ? 429 : 400, detail: errMsg };
      }
      return { outcome: 'uncertain', status: 502, detail: errMsg };
    }
    return { outcome: 'uncertain', status: 502, detail: 'Outcome unknown after retries.' };
  }

  async function uploadMedia({ phoneNumberId, accessToken, file }) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', file.mime);
    form.append('file', new Blob([file.bytes], { type: file.mime }), file.name || 'file');
    let res;
    try {
      res = await fetcher(`${base}/${encodeURIComponent(phoneNumberId)}/media`, {
        method: 'POST',
        signal: AbortSignal.timeout(90000),
        headers: { authorization: 'Bearer ' + accessToken },
        body: form
      });
    } catch (err) {
      return { ok: false, status: 502, error: sanitizeError(err?.message || 'Media upload failed.', accessToken) };
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.id) {
      return {
        ok: false,
        status: res.status >= 400 && res.status < 500 ? 400 : 502,
        error: sanitizeError(json?.error?.message || `Media upload rejected (HTTP ${res.status}).`, accessToken)
      };
    }
    return { ok: true, mediaId: String(json.id) };
  }

  async function sendMessage({ phoneNumberId, accessToken, to, text = '', file, template, interactive, key, store = new Map() }) {
    if (typeof key !== 'string' || !/^[\w-]{8,100}$/.test(key)) {
      return reply(400, 'blocked', 'An Idempotency-Key header of 8 to 100 characters is required.');
    }
    const recipient = String(to ?? '').trim().replace(/^\+/, '').replace(/(?<=\d)[ ()-]+(?=\d)/g, '');
    if (!/^[1-9]\d{6,14}$/.test(recipient)) {
      return reply(400, 'blocked', 'Meta Cloud API requires a recipient phone number with country code.');
    }
    if (!phoneNumberId || !accessToken) {
      return reply(503, 'blocked', 'Meta Cloud API credentials are incomplete.');
    }
    if (!template && !interactive && !file && (!String(text).trim() || String(text).length > 3000)) {
      return reply(400, 'blocked', 'Send {to, text} with up to 3000 characters.');
    }

    const hashParts = [recipient, String(text || '')];
    if (file) hashParts.push(digest(file.bytes).toString('hex'));
    if (template) hashParts.push(JSON.stringify(template));
    if (interactive) hashParts.push(JSON.stringify(interactive));
    const hash = digest(JSON.stringify(hashParts)).toString('hex');

    const prior = store.get(key);
    if (prior) {
      if (prior.hash !== hash) return reply(409, 'blocked', 'This key was used for a different message.');
      if (prior.state === 'accepted') {
        return reply(200, 'accepted', 'Already sent.', { messageId: prior.messageId, duplicate: true });
      }
      if (prior.state === 'uncertain') {
        return reply(409, 'uncertain', 'An earlier attempt has no known outcome; check the chat.');
      }
    }

    let payload;
    let uploadedMedia = null;
    if (template) {
      const tplName = String(template.name || '').trim();
      if (!/^[a-z0-9_]{1,512}$/.test(tplName)) {
        return reply(400, 'blocked', 'Template name must use lowercase letters, numbers, and underscores.');
      }
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'template',
        template: {
          name: tplName,
          language: { code: String(template.languageCode || 'en_US').trim() || 'en_US' },
          ...(Array.isArray(template.components) && template.components.length ? { components: template.components } : {})
        }
      };
    } else if (file) {
      const up = await uploadMedia({ phoneNumberId, accessToken, file });
      if (!up.ok) return reply(up.status, 'blocked', up.error);
      const kind = ['image', 'video', 'audio', 'document'].includes(file.kind) ? file.kind : 'document';
      uploadedMedia = { kind, mediaId: up.mediaId, mime: file.mime, name: file.name || '', size: file.bytes.length };
      const body = { id: up.mediaId };
      if (String(text).trim() && kind !== 'audio') body.caption = String(text).trim();
      if (kind === 'document' && file.name) body.filename = file.name;
      payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: kind, [kind]: body };
    } else if (interactive && typeof interactive === 'object') {
      if (interactive.type === 'location' && interactive.location) {
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'location',
          location: interactive.location
        };
      } else {
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'interactive',
          interactive: interactive.type === 'interactive' && interactive.interactive ? interactive.interactive : interactive
        };
      }
    } else {
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { preview_url: false, body: String(text) }
      };
    }

    const at = now();
    store.set(key, { hash, to: recipient, at, state: 'uncertain' });
    const result = await postJsonWithRetry(`${base}/${encodeURIComponent(phoneNumberId)}/messages`, payload, accessToken);
    if (result.outcome === 'accepted') {
      store.set(key, { hash, to: recipient, at, state: 'accepted', messageId: result.messageId });
      return reply(200, 'accepted', 'Accepted by Meta WhatsApp Cloud API.', {
        messageId: result.messageId,
        ...(uploadedMedia && { media: uploadedMedia })
      });
    }
    if (result.outcome === 'blocked') {
      // Definite rejection by Meta: record blocked so caller can refund credits cleanly.
      store.set(key, { hash, to: recipient, at, state: 'blocked' });
      return reply(result.status, 'blocked', result.detail);
    }
    return reply(result.status, 'uncertain', result.detail);
  }

  async function downloadMedia({ mediaId, accessToken }) {
    if (!mediaId || !accessToken) throw Object.assign(Error('Media ID or token missing.'), { code: 404 });
    const metaRes = await fetcher(`${base}/${encodeURIComponent(mediaId)}`, {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + accessToken }
    });
    const metaJson = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok || !metaJson?.url) {
      throw Object.assign(Error('Meta media lookup failed.'), { code: 404 });
    }
    const fileRes = await fetcher(metaJson.url, {
      method: 'GET',
      signal: AbortSignal.timeout(90000),
      headers: { authorization: 'Bearer ' + accessToken }
    });
    if (!fileRes.ok) throw Object.assign(Error('Meta media download failed.'), { code: 404 });
    const buf = Buffer.from(await fileRes.arrayBuffer());
    if (buf.length > MAX_MEDIA_BYTES) throw Error('Too large.');
    return buf;
  }

  function normalizeWebhookPayload(payload) {
    const batches = [];
    for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
      const wabaId = String(entry?.id || '');
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        if (change?.field !== 'messages') continue;
        const value = change?.value || {};
        const phoneNumberId = String(value?.metadata?.phone_number_id || '');
        const contacts = new Map();
        for (const c of Array.isArray(value?.contacts) ? value.contacts : []) {
          const waId = digitsOnly(c?.wa_id);
          if (waId && c?.profile?.name) contacts.set(waId, String(c.profile.name).slice(0, 80));
        }

        const messages = [];
        for (const m of Array.isArray(value?.messages) ? value.messages : []) {
          const from = digitsOnly(m?.from);
          const id = String(m?.id || '');
          if (!from || !id) continue;
          const type = String(m?.type || '');
          let text = '';
          let media = null;
          let selectedOptionId = '';
          let selectedOptionTitle = '';
          if (type === 'text') text = String(m?.text?.body || '').slice(0, 4000);
          else if (type === 'interactive') {
            const br = m?.interactive?.button_reply;
            const lr = m?.interactive?.list_reply;
            text = String(br?.title || lr?.title || '').slice(0, 4000);
            if (br?.id || lr?.id) {
              selectedOptionId = String(br?.id || lr?.id || '').slice(0, 200);
              selectedOptionTitle = text.slice(0, 200);
            }
          }
          else if (type === 'button') {
            text = String(m?.button?.text || '').slice(0, 4000);
            if (m?.button?.payload) {
              selectedOptionId = String(m.button.payload).slice(0, 200);
              selectedOptionTitle = text.slice(0, 200);
            }
          }
          else if (['image', 'video', 'audio', 'document', 'sticker'].includes(type)) {
            const labelMap = { image: 'Photo', video: 'Video', audio: 'Voice message', document: 'Document', sticker: 'Sticker' };
            const obj = m?.[type] || {};
            text = ('[' + labelMap[type] + '] ' + (obj.caption || obj.filename || '')).trim().slice(0, 4000);
            if (obj.id) {
              media = {
                kind: type,
                mediaId: String(obj.id),
                mime: String(obj.mime_type || '').slice(0, 100),
                name: String(obj.filename || '').slice(0, 120),
                size: Number(obj.file_size || 0)
              };
            }
          } else if (type === 'location') {
            text = '[Location] ' + String(m?.location?.name || m?.location?.address || '').trim();
          } else if (type === 'contacts') {
            text = '[Contact] ' + String(m?.contacts?.[0]?.name?.formatted_name || '').trim();
          } else {
            text = `[${type || 'Message'}]`;
          }
          if (!text) continue;
          messages.push({
            eventKey: `msg:${phoneNumberId}:${id}`,
            entry: {
              chat: from,
              id,
              me: false,
              text,
              at: Number(m?.timestamp) * 1000 || now(),
              name: contacts.get(from) || '',
              ...(media && { media }),
              ...(selectedOptionId && { selectedOptionId, selectedOptionTitle })
            }
          });
        }

        const statuses = [];
        for (const st of Array.isArray(value?.statuses) ? value.statuses : []) {
          const messageId = String(st?.id || '');
          const status = String(st?.status || '');
          if (!messageId || !status) continue;
          const err = st?.errors?.[0];
          statuses.push({
            eventKey: `status:${phoneNumberId}:${messageId}:${status}:${st?.timestamp || ''}`,
            messageId,
            recipientId: digitsOnly(st?.recipient_id),
            status,
            at: Number(st?.timestamp) * 1000 || now(),
            error: err ? String(err.title || err.message || err.code || '').slice(0, 200) : ''
          });
        }

        batches.push({ wabaId, phoneNumberId, messages, statuses });
      }
    }
    return batches;
  }

  return {
    getOnboardingConfig,
    verifyPhoneNumber,
    subscribeAppToWaba,
    exchangeEmbeddedSignup,
    sendMessage,
    downloadMedia,
    normalizeWebhookPayload
  };
}
