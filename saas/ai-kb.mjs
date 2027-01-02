// Workspace-isolated AI Customer Support & Knowledge Base (RAG) service.
// Zero cross-tenant leakage: every query, document, chunk, and retrieval strictly filters by workspace_id.
// Reuses scripts/studio-cloud-ai.mjs providers and adds OpenAI support.
import { randomUUID } from 'node:crypto';
import { fail, validateUpload } from './security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';
import { aiProviders, askProvider } from '../scripts/studio-cloud-ai.mjs';

const EXTENDED_PROVIDERS = {
  ...aiProviders,
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' }
};

// Lightweight deterministic normalized hashed n-gram vector for zero-dependency semantic + keyword hybrid retrieval.
const EMBED_DIM = 96;
export function computeLocalEmbedding(text) {
  const vec = new Array(EMBED_DIM).fill(0);
  const tokens = String(text || '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter(t => t.length >= 2);
  if (!tokens.length) return vec;
  const hash = str => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    vec[hash(t) % EMBED_DIM] += 1;
    if (i + 1 < tokens.length) vec[hash(t + ' ' + tokens[i + 1]) % EMBED_DIM] += 0.6;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map(v => Math.round((v / norm) * 10000) / 10000);
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += Number(a[i] || 0) * Number(b[i] || 0);
  return dot;
}

export function extractDocumentText(bytes, mimeType) {
  const raw = bytes.toString('utf8');
  if (mimeType === 'text/html') {
    return raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (mimeType === 'application/pdf') {
    // Extract readable ASCII text runs from uncompressed PDF streams (safe zero-dep extractor).
    const parts = raw.match(/\(([^()]{3,200})\)\s*Tj/g) || [];
    const joined = parts.map(p => p.slice(1, p.lastIndexOf(')'))).join(' ').replace(/\s+/g, ' ').trim();
    return joined || raw.replace(/[^\x20-\x7E\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50_000);
  }
  return raw.replace(/\r\n?/g, '\n').trim();
}

export function chunkText(text, { chunkSize = 700, overlap = 120 } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chunks = [];
  let start = 0;
  while (start < clean.length && chunks.length < 200) {
    let end = Math.min(clean.length, start + chunkSize);
    if (end < clean.length) {
      const breakAt = Math.max(clean.lastIndexOf('\n\n', end), clean.lastIndexOf('. ', end));
      if (breakAt > start + chunkSize * 0.4) end = breakAt + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

export function createAiKbService({ db, vault, objectStore, audit, aiFetcher = fetch, now = Date.now }) {
  async function getConfig(ctx) {
    requirePermission(ctx, 'ai:read');
    const { rows } = await db.query(
      `SELECT ai_provider AS provider, ai_model AS model, ai_system_prompt AS systemPrompt,
              ai_escalation_enabled AS escalationEnabled, ai_min_confidence AS minConfidence,
              CASE WHEN ai_credentials_enc <> '' THEN 1 ELSE 0 END AS hasKey
       FROM saas_workspace_settings WHERE workspace_id = ?`,
      [ctx.workspace.id]
    );
    const r = rows[0] || {};
    return {
      provider: r.provider || '',
      model: r.model || '',
      hasKey: asBool(r.hasKey ?? r.haskey),
      systemPrompt: r.systemPrompt || r.systemprompt || '',
      escalationEnabled: asBool(r.escalationEnabled ?? r.escalationenabled ?? true),
      minConfidence: Number(r.minConfidence ?? r.minconfidence ?? 0.45),
      providers: Object.entries(EXTENDED_PROVIDERS).map(([id, p]) => ({ id, name: p.name, model: p.model, keyless: Boolean(p.keyless) }))
    };
  }

  async function saveConfig(ctx, input = {}) {
    requirePermission(ctx, 'ai:manage');
    const wsId = ctx.workspace.id;
    const provider = String(input.provider || '').trim();
    if (provider && !Object.hasOwn(EXTENDED_PROVIDERS, provider)) fail('Choose a supported AI provider.');
    const spec = EXTENDED_PROVIDERS[provider];
    const model = String(input.model || spec?.model || '').trim().slice(0, 100);
    const { rows: curRows } = await db.query('SELECT ai_credentials_enc, ai_provider FROM saas_workspace_settings WHERE workspace_id = ?', [wsId]);
    let enc = curRows[0]?.ai_credentials_enc || '';
    if (input.clearKey === true) {
      enc = '';
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      enc = vault.encryptJson({ apiKey: input.apiKey.trim() });
    } else if (provider && curRows[0]?.ai_provider && curRows[0].ai_provider !== provider) {
      enc = '';
    }
    await db.query(
      `UPDATE saas_workspace_settings
       SET ai_provider = ?, ai_model = ?, ai_credentials_enc = ?, ai_key_version = ?, ai_system_prompt = ?,
           ai_escalation_enabled = ?, ai_min_confidence = ?, updated_at = ?
       WHERE workspace_id = ?`,
      [
        provider, model, enc, vault.activeVersion,
        String(input.systemPrompt || '').trim().slice(0, 2000),
        toDbBool(db, input.escalationEnabled !== false),
        Math.max(0, Math.min(1, Number(input.minConfidence ?? 0.45))),
        toDbTime(db, now()), wsId
      ]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'ai_config_updated', resourceType: 'workspace_settings', resourceId: wsId, summary: `Updated workspace AI configuration (${provider || 'disabled'}).` });
    return getConfig(ctx);
  }

  async function listKnowledgeBases(ctx) {
    requirePermission(ctx, 'ai:read');
    const { rows } = await db.query(
      `SELECT kb.id, kb.name, kb.description, kb.status, kb.created_at AS createdAt,
              (SELECT count(*) FROM saas_knowledge_documents d WHERE d.knowledge_base_id = kb.id AND d.workspace_id = kb.workspace_id) AS docCount,
              (SELECT count(*) FROM saas_knowledge_chunks c WHERE c.knowledge_base_id = kb.id AND c.workspace_id = kb.workspace_id) AS chunkCount
       FROM saas_knowledge_bases kb
       WHERE kb.workspace_id = ? AND kb.status <> 'archived'
       ORDER BY kb.created_at DESC`,
      [ctx.workspace.id]
    );
    return {
      knowledgeBases: rows.map(r => ({
        id: r.id, name: r.name, description: r.description || '', status: r.status,
        docCount: Number(r.docCount ?? r.doccount ?? 0),
        chunkCount: Number(r.chunkCount ?? r.chunkcount ?? 0),
        createdAt: asMs(r.createdAt ?? r.createdat)
      }))
    };
  }

  async function createKnowledgeBase(ctx, { name, description = '' } = {}) {
    requirePermission(ctx, 'ai:manage');
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 80) fail('Knowledge base name needs 1 to 80 characters.');
    const id = 'kb_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_knowledge_bases(id, workspace_id, name, description, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      [id, ctx.workspace.id, cleanName, String(description || '').trim().slice(0, 300), tsDb, tsDb]
    );
    await audit.log({ workspaceId: ctx.workspace.id, actorUserId: ctx.user.id, eventType: 'kb_created', resourceType: 'knowledge_base', resourceId: id, summary: `Created knowledge base "${cleanName}".` });
    return { id, name: cleanName, description: String(description || '').trim() };
  }

  async function listDocuments(ctx, kbId) {
    requirePermission(ctx, 'ai:read');
    const { rows } = await db.query(
      `SELECT id, knowledge_base_id AS knowledgeBaseId, title, filename, mime_type AS mimeType,
              size_bytes AS sizeBytes, chunk_count AS chunkCount, status, error_detail AS errorDetail, created_at AS createdAt
       FROM saas_knowledge_documents
       WHERE workspace_id = ? AND knowledge_base_id = ?
       ORDER BY created_at DESC`,
      [ctx.workspace.id, kbId]
    );
    return {
      documents: rows.map(r => ({
        id: r.id, knowledgeBaseId: r.knowledgeBaseId || r.knowledgebaseid, title: r.title, filename: r.filename,
        mimeType: r.mimeType || r.mimetype, sizeBytes: Number(r.sizeBytes ?? r.sizebytes ?? 0),
        chunkCount: Number(r.chunkCount ?? r.chunkcount ?? 0), status: r.status,
        errorDetail: r.errorDetail || r.errordetail || '', createdAt: asMs(r.createdAt ?? r.createdat)
      }))
    };
  }

  async function uploadDocument(ctx, kbId, { title, filename, mimeType = 'text/plain', textContent = '', base64Data = '' } = {}) {
    requirePermission(ctx, 'ai:manage');
    const wsId = ctx.workspace.id;
    const { rows: kbRows } = await db.query('SELECT id FROM saas_knowledge_bases WHERE id = ? AND workspace_id = ?', [kbId, wsId]);
    if (!kbRows.length) fail('Knowledge base not found.', 404);

    const b64 = base64Data || (textContent ? Buffer.from(String(textContent), 'utf8').toString('base64') : '');
    const valid = validateUpload({ name: filename || `${title || 'document'}.txt`, mimeType, base64Data: b64, kind: 'kb' });
    const extracted = extractDocumentText(valid.bytes, valid.mimeType);
    if (!extracted || extracted.length < 5) fail('Document contains no extractable text.');

    const docId = 'doc_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const stored = await objectStore.putObject(wsId, `kb/${kbId}/${docId}-${valid.name}`, valid.bytes, valid.mimeType);
    const chunks = chunkText(extracted);
    const tsDb = toDbTime(db, now());

    await db.tx(async txDb => {
      await txDb.query(
        `INSERT INTO saas_knowledge_documents(id, workspace_id, knowledge_base_id, title, filename, mime_type, size_bytes, storage_key, checksum_sha256, chunk_count, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'indexed', ?)`,
        [docId, wsId, kbId, String(title || valid.name).trim().slice(0, 120), valid.name, valid.mimeType, valid.bytes.length, stored.key, valid.checksum, chunks.length, tsDb]
      );
      for (let i = 0; i < chunks.length; i++) {
        const embedding = computeLocalEmbedding(chunks[i]);
        await txDb.query(
          `INSERT INTO saas_knowledge_chunks(id, workspace_id, knowledge_base_id, document_id, chunk_index, content, embedding_json, token_estimate, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ['chk_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, kbId, docId, i, chunks[i], toDbJson(txDb, embedding), Math.ceil(chunks[i].length / 4), tsDb]
        );
      }
    }, { userId: ctx.user.id, workspaceId: wsId });

    return { id: docId, title: String(title || valid.name).trim(), chunkCount: chunks.length, status: 'indexed' };
  }

  async function deleteDocument(ctx, docId) {
    requirePermission(ctx, 'ai:manage');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT storage_key FROM saas_knowledge_documents WHERE id = ? AND workspace_id = ?', [docId, wsId]);
    if (!rows[0]) fail('Document not found.', 404);
    await db.query('DELETE FROM saas_knowledge_documents WHERE id = ? AND workspace_id = ?', [docId, wsId]);
    if (rows[0].storage_key) await objectStore.deleteObject(wsId, rows[0].storage_key).catch(() => {});
    return { ok: true };
  }

  // Strictly tenant-scoped hybrid vector + keyword retrieval.
  async function retrieve(workspaceId, kbId, queryText, { topK = 4 } = {}) {
    const q = String(queryText || '').trim();
    if (!q) return [];
    const params = [workspaceId];
    const kbClause = kbId ? ' AND c.knowledge_base_id = ?' : '';
    if (kbId) params.push(kbId);
    const { rows } = await db.query(
      `SELECT c.id, c.knowledge_base_id AS knowledgeBaseId, c.document_id AS documentId, c.content,
              c.embedding_json AS embeddingJson, d.title AS documentTitle
       FROM saas_knowledge_chunks c
       JOIN saas_knowledge_documents d ON d.id = c.document_id
       WHERE c.workspace_id = ?${kbClause}
       LIMIT 1000`,
      params
    );
    const qVec = computeLocalEmbedding(q);
    const qTerms = [...new Set(q.toLowerCase().split(/\W+/).filter(w => w.length >= 2))];
    const scored = rows.map(r => {
      const vec = asJson(r.embeddingJson ?? r.embeddingjson, []);
      const vecScore = cosineSim(qVec, vec);
      const lower = String(r.content || '').toLowerCase();
      const kwHits = qTerms.length ? qTerms.filter(t => lower.includes(t)).length / qTerms.length : 0;
      const score = Math.round((vecScore * 0.65 + kwHits * 0.35) * 1000) / 1000;
      return {
        chunkId: r.id,
        knowledgeBaseId: r.knowledgeBaseId || r.knowledgebaseid,
        documentId: r.documentId || r.documentid,
        documentTitle: r.documentTitle || r.documenttitle || '',
        content: r.content,
        score
      };
    }).filter(x => x.score > 0.05).sort((a, b) => b.score - a.score).slice(0, topK);
    return scored;
  }

  async function generateSupportReply({ workspaceId, kbId = null, conversationId = null, customerMessage, contactName = '', customPrompt = '', recentMessages = [] }) {
    const started = now();
    const { rows } = await db.query('SELECT * FROM saas_workspace_settings WHERE workspace_id = ?', [workspaceId]);
    const settings = rows[0] || {};
    const provider = settings.ai_provider || '';
    const model = settings.ai_model || EXTENDED_PROVIDERS[provider]?.model || '';
    const minConfidence = Number(settings.ai_min_confidence ?? 0.45);
    const escalationEnabled = asBool(settings.ai_escalation_enabled ?? true);
    const sources = kbId ? await retrieve(workspaceId, kbId, customerMessage, { topK: 4 }) : [];
    const topScore = sources[0]?.score || 0;

    // Escalate immediately when the customer explicitly asks for a human.
    if (escalationEnabled && /\b(human|agent|representative|manager|refund dispute|legal|complaint)\b/i.test(customerMessage || '')) {
      await logAiRun({ workspaceId, conversationId, kbId, provider, model, latencyMs: now() - started, confidence: topScore, escalated: true, status: 'escalated', errorDetail: 'Customer requested human escalation' });
      return { escalated: true, reason: 'Customer requested human assistance.', sources, confidence: topScore, reply: '' };
    }

    // Without sufficient KB confidence and no configured LLM, escalate safely instead of inventing answers.
    const creds = settings.ai_credentials_enc ? vault.decryptJson(settings.ai_credentials_enc, {}) : {};
    const hasLiveProvider = Boolean(provider && Object.hasOwn(EXTENDED_PROVIDERS, provider) && (EXTENDED_PROVIDERS[provider].keyless || creds.apiKey));
    if (kbId && escalationEnabled && topScore < Math.min(minConfidence, 0.25) && !hasLiveProvider) {
      await logAiRun({ workspaceId, conversationId, kbId, provider, model, latencyMs: now() - started, confidence: topScore, escalated: true, status: 'escalated', errorDetail: 'Low KB confidence' });
      return { escalated: true, reason: 'Not enough verified knowledge base context to answer safely.', sources, confidence: topScore, reply: '' };
    }

    if (!hasLiveProvider) {
      const msg = sources.length
        ? `Based on our docs (${sources[0].documentTitle}): ${sources[0].content.slice(0, 420)}`
        : '';
      if (!msg) {
        await logAiRun({ workspaceId, conversationId, kbId, provider, model, latencyMs: now() - started, confidence: 0, escalated: true, status: 'escalated', errorDetail: 'AI provider not configured' });
        return { escalated: true, reason: 'AI provider is not configured for this workspace.', sources, confidence: 0, reply: '' };
      }
      await logAiRun({ workspaceId, conversationId, kbId, provider: 'kb-extractive', model: 'hybrid-rag', latencyMs: now() - started, confidence: topScore, escalated: false, status: 'completed' });
      return { escalated: false, reply: msg, sources, confidence: topScore, provider: 'kb-extractive' };
    }

    const system = [
      'You are a careful customer support assistant for a business on WhatsApp.',
      'Only answer facts supported by the KNOWLEDGE CONTEXT below. Never invent prices, refunds, policies, or legal claims.',
      'If unsure or if the customer asks for a human/refund/exception, reply with exactly: [ESCALATE] followed by a short reason.',
      settings.ai_system_prompt || '',
      customPrompt || '',
      sources.length ? 'KNOWLEDGE CONTEXT:\n' + sources.map((s, i) => `[${i + 1} ${s.documentTitle}] ${s.content}`).join('\n---\n') : 'No knowledge base documents matched.'
    ].filter(Boolean).join('\n\n');

    const userText = [
      contactName ? `Customer: ${contactName}` : '',
      recentMessages.length ? 'Recent messages:\n' + recentMessages.slice(-6).map(m => `${m.direction === 'out' ? 'Agent' : 'Customer'}: ${m.body}`).join('\n') : '',
      `Latest message: ${customerMessage}`
    ].filter(Boolean).join('\n\n');

    try {
      const out = provider === 'openai'
        ? await (async () => {
            const r = await aiFetcher(EXTENDED_PROVIDERS.openai.url, {
              method: 'POST',
              headers: { authorization: 'Bearer ' + creds.apiKey, 'content-type': 'application/json' },
              body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: userText }], max_tokens: 600 })
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) fail(`OpenAI returned HTTP ${r.status}.`, 502);
            return String(j?.choices?.[0]?.message?.content || '').trim();
          })()
        : await askProvider({ provider, model, key: creds.apiKey || '' }, { system, user: userText }, aiFetcher);

      const escalated = out.startsWith('[ESCALATE]');
      const promptTokens = Math.ceil((system.length + userText.length) / 4);
      const completionTokens = Math.ceil(out.length / 4);
      await logAiRun({
        workspaceId, conversationId, kbId, provider, model, promptTokens, completionTokens,
        latencyMs: now() - started, confidence: Math.max(topScore, escalated ? 0.2 : 0.7),
        escalated, status: escalated ? 'escalated' : 'completed'
      });
      if (escalated) {
        return { escalated: true, reason: out.replace(/^\[ESCALATE\]\s*/, '') || 'Escalated by AI guardrail.', sources, confidence: topScore, reply: '' };
      }
      return { escalated: false, reply: out, sources, confidence: Math.max(topScore, 0.7), provider, model };
    } catch (err) {
      await logAiRun({ workspaceId, conversationId, kbId, provider, model, latencyMs: now() - started, confidence: topScore, escalated: true, status: 'failed', errorDetail: err.message });
      return { escalated: true, reason: 'AI assistant unavailable; escalated to human.', sources, confidence: topScore, reply: '' };
    }
  }

  async function logAiRun({ workspaceId, conversationId, kbId, provider, model, promptTokens = 0, completionTokens = 0, latencyMs = 0, confidence = 0, escalated = false, status, errorDetail = '' }) {
    await db.query(
      `INSERT INTO saas_ai_logs(id, workspace_id, conversation_id, knowledge_base_id, provider, model, prompt_tokens, completion_tokens, latency_ms, confidence, escalated, status, error_detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'ail_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, conversationId || null, kbId || null,
        String(provider || ''), String(model || ''), promptTokens, completionTokens, latencyMs,
        Number(confidence || 0), toDbBool(db, escalated), status, String(errorDetail || '').slice(0, 300), toDbTime(db, now())
      ]
    );
  }

  async function listLogs(ctx, limit = 50) {
    requirePermission(ctx, 'ai:read');
    const { rows } = await db.query(
      `SELECT id, conversation_id AS conversationId, knowledge_base_id AS knowledgeBaseId, provider, model,
              prompt_tokens AS promptTokens, completion_tokens AS completionTokens, latency_ms AS latencyMs,
              confidence, escalated, status, error_detail AS errorDetail, created_at AS createdAt
       FROM saas_ai_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?`,
      [ctx.workspace.id, Math.max(1, Math.min(200, Number(limit) || 50))]
    );
    return {
      logs: rows.map(r => ({ ...r, escalated: asBool(r.escalated), createdAt: asMs(r.createdAt ?? r.createdat) }))
    };
  }

  return {
    getConfig,
    saveConfig,
    listKnowledgeBases,
    createKnowledgeBase,
    listDocuments,
    uploadDocument,
    deleteDocument,
    retrieve,
    generateSupportReply,
    listLogs
  };
}
