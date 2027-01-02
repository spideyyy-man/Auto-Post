// AI Content Studio for LinkedIn post generation, rewriting, repurposing, and LinkedIn -> WhatsApp adaptation.
// Reuses workspace encrypted AI provider settings (scripts/studio-cloud-ai.mjs + OpenAI) and credits ledger.
// Clearly labels mode='structured_template' when no live LLM key is configured — never fakes live AI output.
import { randomUUID } from 'node:crypto';
import { fail } from './security.mjs';
import { asJson, asMs, toDbBool, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';
import { aiProviders, askProvider } from '../scripts/studio-cloud-ai.mjs';

export const CONTENT_MODES = [
  'topic_to_post',
  'rewrite',
  'educational_technical',
  'storytelling_thought_leadership',
  'founder_announcement',
  'product_launch_case_study',
  'repurpose'
];

const MODE_LABELS = {
  topic_to_post: 'Topic to LinkedIn post',
  rewrite: 'Rewrite & improve draft',
  educational_technical: 'Educational / Technical breakdown',
  storytelling_thought_leadership: 'Storytelling / Thought leadership',
  founder_announcement: 'Founder / Company announcement',
  product_launch_case_study: 'Product launch / Case study',
  repurpose: 'Repurpose existing content'
};

function buildStructuredPost({ mode, topic, sourceText, tone, audience, industry, writingStyle, includeHooks, includeCta, includeHashtags }) {
  const core = (topic || sourceText || 'your update').trim();
  const shortLine = core.replace(/\s+/g, ' ').slice(0, 140);
  const hook = includeHooks
    ? (mode === 'educational_technical'
        ? `Most teams in ${industry || 'B2B'} miss this about ${shortLine}:`
        : mode === 'founder_announcement'
          ? `Big milestone to share with our ${audience || 'community'}:`
          : mode === 'product_launch_case_study'
            ? `How we approached ${shortLine} — and what actually worked:`
            : mode === 'storytelling_thought_leadership'
              ? `A quick lesson from working closely with ${audience || 'customers'} on ${shortLine}:`
              : `Here is a practical perspective on ${shortLine}:`)
    : '';

  const bullets = sourceText
    ? sourceText.split(/[\n.!?]+/).map(s => s.trim()).filter(Boolean).slice(0, 4).map(s => `• ${s}`)
    : [
        `• Focus on the real problem your ${audience || 'audience'} feels every week.`,
        `• Share concrete numbers, decisions, or trade-offs — not slogans.`,
        `• Keep the tone ${tone || 'clear and grounded'} (${writingStyle || 'concise'}).`
      ];

  const cta = includeCta
    ? `What has been your experience with this? Share your take in the comments.`
    : '';

  const tagBase = `${industry || ''} ${topic || ''}`.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  const tags = includeHashtags
    ? [...new Set(['LinkedIn', ...tagBase.map(w => w[0].toUpperCase() + w.slice(1))])].slice(0, 5).map(t => `#${t}`).join(' ')
    : '';

  const post = [hook, '', bullets.join('\n'), '', cta, tags].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n').trim();
  return {
    post: post.slice(0, 3000),
    hooks: includeHooks ? [
      hook,
      `Unpopular take on ${shortLine}:`,
      `3 lessons we learned from ${shortLine}:`
    ] : [],
    cta,
    hashtags: tags ? tags.split(/\s+/) : []
  };
}

export function createContentStudioService({ db, vault, aiKb, billing, audit, aiFetcher = fetch, now = Date.now }) {
  async function loadWorkspaceAi(workspaceId) {
    const { rows } = await db.query('SELECT * FROM saas_workspace_settings WHERE workspace_id = ?', [workspaceId]);
    const s = rows[0] || {};
    const provider = s.ai_provider || '';
    const model = s.ai_model || '';
    const creds = s.ai_credentials_enc ? vault.decryptJson(s.ai_credentials_enc, {}) : {};
    const isKnown = provider === 'openai' || Object.hasOwn(aiProviders, provider);
    const hasLiveKey = Boolean(provider && isKnown && (provider === 'ollama' || creds.apiKey));
    return { provider, model, apiKey: creds.apiKey || '', hasLiveKey, systemPrompt: s.ai_system_prompt || '' };
  }

  async function callLlm(aiCfg, system, user) {
    if (aiCfg.provider === 'openai') {
      const r = await aiFetcher('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(25_000),
        headers: { authorization: `Bearer ${aiCfg.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: aiCfg.model || 'gpt-4o-mini',
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          max_tokens: 900
        })
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) fail(`OpenAI returned HTTP ${r.status}.`, 502);
      return String(j?.choices?.[0]?.message?.content || '').trim();
    }
    return askProvider(
      { provider: aiCfg.provider, model: aiCfg.model || aiProviders[aiCfg.provider]?.model, key: aiCfg.apiKey },
      { system, user },
      aiFetcher
    );
  }

  async function generateLinkedInPost(ctx, input = {}) {
    requirePermission(ctx, 'ai:use');
    const wsId = ctx.workspace.id;
    const mode = CONTENT_MODES.includes(input.mode) ? input.mode : 'topic_to_post';
    const topic = String(input.topic || '').trim().slice(0, 600);
    const sourceText = String(input.sourceText || '').trim().slice(0, 5000);
    if (!topic && !sourceText) fail('Provide a topic or source text to generate a LinkedIn post.');

    const tone = String(input.tone || 'credible, direct').trim().slice(0, 120);
    const audience = String(input.audience || 'founders and operators').trim().slice(0, 160);
    const industry = String(input.industry || 'SaaS').trim().slice(0, 100);
    const writingStyle = String(input.writingStyle || 'short punchy paragraphs').trim().slice(0, 160);
    const includeHooks = input.includeHooks !== false;
    const includeCta = input.includeCta !== false;
    const includeHashtags = input.includeHashtags !== false;

    const category = mode === 'rewrite' ? 'content_rewrite' : mode === 'repurpose' ? 'content_repurpose' : 'content_generate';
    const chargeKey = `studio:${wsId}:${randomUUID()}`;
    const charge = billing
      ? await billing.chargeUsage({
          workspaceId: wsId,
          provider: 'ai',
          category,
          idempotencyKey: chargeKey,
          detail: `Content Studio (${MODE_LABELS[mode]})`
        })
      : { charged: 0 };

    const started = now();
    const aiCfg = await loadWorkspaceAi(wsId);
    const kbContext = input.knowledgeBaseId && aiKb
      ? await aiKb.retrieve(wsId, input.knowledgeBaseId, topic || sourceText.slice(0, 200), { topK: 3 }).catch(() => [])
      : [];

    if (!aiCfg.hasLiveKey) {
      const drafted = buildStructuredPost({ mode, topic, sourceText, tone, audience, industry, writingStyle, includeHooks, includeCta, includeHashtags });
      await db.query(
        `INSERT INTO saas_ai_logs(id, workspace_id, knowledge_base_id, provider, model, latency_ms, confidence, escalated, status, error_detail, created_at)
         VALUES (?, ?, ?, 'structured-template', 'no-llm-configured', ?, 0.5, ?, 'completed', 'Workspace AI key not configured; returned structured editable draft.', ?)`,
        ['ail_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, input.knowledgeBaseId || null, now() - started, toDbBool(db, false), toDbTime(db, now())]
      );
      return {
        mode: 'structured_template',
        notice: 'No live AI provider key is configured for this workspace. Returning an editable structured draft.',
        postType: mode,
        content: drafted.post,
        hooks: drafted.hooks,
        cta: drafted.cta,
        hashtags: drafted.hashtags,
        creditsCharged: charge.charged || 0
      };
    }

    const system = [
      'You are an expert B2B LinkedIn editor writing authentic, human-sounding posts.',
      'Avoid buzzwords, clickbait, fake metrics, or fabricated case studies.',
      `Format: ${MODE_LABELS[mode]}. Tone: ${tone}. Audience: ${audience}. Industry: ${industry}. Style: ${writingStyle}.`,
      includeHooks ? 'Start with a crisp 1-2 line scroll-stopping hook.' : 'No exaggerated hook.',
      includeCta ? 'End with one thoughtful question or CTA.' : 'No CTA.',
      includeHashtags ? 'Include 3 to 5 relevant hashtags on the last line.' : 'Do not add hashtags.',
      'Return only the ready-to-publish LinkedIn post text (max 2800 chars).',
      aiCfg.systemPrompt,
      kbContext.length ? 'VERIFIED WORKSPACE KNOWLEDGE:\n' + kbContext.map(k => `- ${k.documentTitle}: ${k.content}`).join('\n') : ''
    ].filter(Boolean).join('\n\n');

    const user = [
      topic ? `Topic: ${topic}` : '',
      sourceText ? `Source content:\n${sourceText}` : ''
    ].filter(Boolean).join('\n\n');

    try {
      const output = await callLlm(aiCfg, system, user);
      await db.query(
        `INSERT INTO saas_ai_logs(id, workspace_id, knowledge_base_id, provider, model, prompt_tokens, completion_tokens, latency_ms, confidence, escalated, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.85, ?, 'completed', ?)`,
        [
          'ail_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, input.knowledgeBaseId || null,
          aiCfg.provider, aiCfg.model || '', Math.ceil((system.length + user.length) / 4), Math.ceil(output.length / 4),
          now() - started, toDbBool(db, false), toDbTime(db, now())
        ]
      );
      await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'content_studio_generated', resourceType: 'ai_content', resourceId: mode, summary: `Generated LinkedIn post via ${aiCfg.provider} (${MODE_LABELS[mode]}).` });
      return {
        mode: 'live_ai',
        provider: aiCfg.provider,
        model: aiCfg.model || '',
        postType: mode,
        content: output.slice(0, 3000),
        hooks: [],
        cta: '',
        hashtags: output.match(/#[A-Za-z0-9_]+/g) || [],
        sources: kbContext.map(k => k.documentTitle),
        creditsCharged: charge.charged || 0
      };
    } catch (err) {
      if (billing && charge.charged > 0) {
        await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: `AI generation failed: ${err.message}` }).catch(() => {});
      }
      await db.query(
        `INSERT INTO saas_ai_logs(id, workspace_id, provider, model, latency_ms, escalated, status, error_detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?)`,
        ['ail_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, aiCfg.provider, aiCfg.model || '', now() - started, toDbBool(db, false), String(err.message).slice(0, 300), toDbTime(db, now())]
      );
      throw err;
    }
  }

  async function repurposeLinkedInToWhatsApp(ctx, { postId = '', text = '', tone = 'friendly, concise' } = {}) {
    requirePermission(ctx, 'ai:use');
    const wsId = ctx.workspace.id;
    let source = String(text || '').trim();
    if (!source && postId) {
      const { rows } = await db.query('SELECT body FROM saas_linkedin_posts WHERE id = ? AND workspace_id = ?', [postId, wsId]);
      if (!rows[0]) fail('LinkedIn post not found.', 404);
      source = rows[0].body;
    }
    if (!source) fail('Provide LinkedIn post text or a postId to repurpose.');

    const chargeKey = `repurpose-wa:${wsId}:${randomUUID()}`;
    const charge = billing
      ? await billing.chargeUsage({ workspaceId: wsId, provider: 'ai', category: 'content_repurpose', idempotencyKey: chargeKey, referenceId: postId || '', detail: 'Repurpose LinkedIn post to WhatsApp' })
      : { charged: 0 };

    const aiCfg = await loadWorkspaceAi(wsId);
    if (!aiCfg.hasLiveKey) {
      const clean = source.replace(/#[A-Za-z0-9_]+/g, '').replace(/\n{3,}/g, '\n\n').trim();
      const snippet = clean.length > 420 ? clean.slice(0, 417) + '...' : clean;
      return {
        mode: 'structured_template',
        notice: 'No live AI provider key configured; returning a concise WhatsApp-ready adaptation.',
        message: `Hi {name},\n\n${snippet}\n\nReply here if you'd like the details.`,
        creditsCharged: charge.charged || 0
      };
    }

    try {
      const out = await callLlm(
        aiCfg,
        `Rewrite this LinkedIn post into one short, warm WhatsApp update (< 600 chars, no hashtags, keep {name} greeting placeholder, tone: ${tone}).`,
        source
      );
      return { mode: 'live_ai', provider: aiCfg.provider, message: out.slice(0, 1000), creditsCharged: charge.charged || 0 };
    } catch (err) {
      if (billing && charge.charged > 0) {
        await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: `Repurpose failed: ${err.message}` }).catch(() => {});
      }
      throw err;
    }
  }

  async function listBrandVoices(ctx) {
    requirePermission(ctx, 'ai:use');
    const { rows } = await db.query('SELECT * FROM saas_brand_voices WHERE workspace_id = ? ORDER BY updated_at DESC', [ctx.workspace.id]);
    return {
      voices: rows.map(r => ({
        id: r.id, workspaceId: r.workspace_id, name: r.name, tone: r.tone || '',
        audience: r.audience || '', industry: r.industry || '', writingStyle: r.writing_style || '',
        avoidTerms: asJson(r.avoid_terms_json, []), examplePost: r.example_post || '',
        createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
      }))
    };
  }

  async function saveBrandVoice(ctx, input = {}) {
    requirePermission(ctx, 'ai:use');
    const wsId = ctx.workspace.id;
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) fail('Brand voice name is required.');
    const avoidTerms = Array.isArray(input.avoidTerms)
      ? input.avoidTerms.map(t => String(t).trim()).filter(Boolean).slice(0, 20)
      : String(input.avoidTerms || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 20);
    const tsDb = toDbTime(db, now());
    if (input.id) {
      const { rowCount } = await db.query(
        'UPDATE saas_brand_voices SET name = ?, tone = ?, audience = ?, industry = ?, writing_style = ?, avoid_terms_json = ?, example_post = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        [name, String(input.tone || '').slice(0, 120), String(input.audience || '').slice(0, 160), String(input.industry || '').slice(0, 100), String(input.writingStyle || '').slice(0, 160), toDbJson(db, avoidTerms), String(input.examplePost || '').slice(0, 2000), tsDb, input.id, wsId]
      );
      if (!rowCount) fail('Brand voice not found.', 404);
      return listBrandVoices(ctx);
    }
    await db.query(
      'INSERT INTO saas_brand_voices(id, workspace_id, name, tone, audience, industry, writing_style, avoid_terms_json, example_post, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['bv_' + randomUUID().replace(/-/g, '').slice(0, 14), wsId, name, String(input.tone || '').slice(0, 120), String(input.audience || '').slice(0, 160), String(input.industry || '').slice(0, 100), String(input.writingStyle || '').slice(0, 160), toDbJson(db, avoidTerms), String(input.examplePost || '').slice(0, 2000), ctx.user.id, tsDb, tsDb]
    );
    return listBrandVoices(ctx);
  }

  async function deleteBrandVoice(ctx, id) {
    requirePermission(ctx, 'ai:use');
    await db.query('DELETE FROM saas_brand_voices WHERE id = ? AND workspace_id = ?', [id, ctx.workspace.id]);
    return { ok: true };
  }

  // 1 Idea -> 4 genuinely adapted platform drafts (NEVER auto-published).
  async function generateMultiPlatformPack(ctx, input = {}) {
    requirePermission(ctx, 'ai:use');
    const wsId = ctx.workspace.id;
    const idea = String(input.idea || input.topic || '').trim().slice(0, 800);
    if (!idea) fail('Provide an idea or topic to generate a 4-platform pack.');

    let voice = null;
    if (input.brandVoiceId) {
      const { rows } = await db.query('SELECT * FROM saas_brand_voices WHERE id = ? AND workspace_id = ?', [input.brandVoiceId, wsId]);
      voice = rows[0] || null;
    }
    const tone = String(input.tone || voice?.tone || 'credible, direct').slice(0, 120);
    const audience = String(input.audience || voice?.audience || 'customers and founders').slice(0, 160);
    const industry = String(input.industry || voice?.industry || 'SaaS').slice(0, 100);
    const style = String(input.writingStyle || voice?.writing_style || 'clear and concise').slice(0, 160);
    const tagSlug = (industry.toLowerCase().replace(/[^a-z0-9]/g, '') || 'Business');

    const chargeKey = `pack:${wsId}:${randomUUID()}`;
    const charge = billing
      ? await billing.chargeUsage({ workspaceId: wsId, provider: 'ai', category: 'multi_platform_pack', idempotencyKey: chargeKey, detail: 'AI 4-platform content pack' })
      : { charged: 0 };

    const aiCfg = await loadWorkspaceAi(wsId);
    if (!aiCfg.hasLiveKey) {
      const liDraft = buildStructuredPost({ mode: 'storytelling_thought_leadership', topic: idea, sourceText: input.sourceText || '', tone, audience, industry, writingStyle: style, includeHooks: true, includeCta: true, includeHashtags: true }).post;
      const igCaption = `${idea}\n\nHere is what matters most for ${audience}:\n- Keep it practical.\n- Measure what actually moves the needle.\n\nComment "INFO" if you want our breakdown.\n\n#${tagSlug} #ContentStrategy #Growth`;
      const reelCaption = `Quick 30s take on ${idea} — save this for later!\n\nComment "LINK" and we will DM you the guide.\n\n#Reels #${tagSlug}`;
      const waDraft = `Hi {name},\n\nQuick update on ${idea.slice(0, 180)}.\n\nReply YES if you would like us to share the short summary with you.`;
      return {
        mode: 'structured_template',
        autoPublished: false,
        notice: 'No live AI provider key configured; returned 4 editable platform-adapted drafts.',
        drafts: {
          instagramPost: { platform: 'instagram', format: 'post', caption: igCaption },
          instagramReelCaption: { platform: 'instagram', format: 'reel', caption: reelCaption },
          linkedinPost: { platform: 'linkedin', format: 'post', body: liDraft },
          whatsappDraft: { platform: 'whatsapp', format: 'broadcast', text: waDraft }
        },
        creditsCharged: charge.charged || 0
      };
    }

    try {
      const sys = `Return ONLY valid JSON with keys: instagramPost, instagramReelCaption, linkedinPost, whatsappDraft. Adapt genuinely for each platform. Tone: ${tone}. Audience: ${audience}. Industry: ${industry}. Style: ${style}. Avoid fabricating metrics.`;
      const raw = await callLlm(aiCfg, sys, `Idea: ${idea}\n${input.sourceText ? 'Notes: ' + input.sourceText : ''}`);
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      return {
        mode: 'live_ai',
        autoPublished: false,
        provider: aiCfg.provider,
        drafts: {
          instagramPost: { platform: 'instagram', format: 'post', caption: String(parsed.instagramPost || idea).slice(0, 2200) },
          instagramReelCaption: { platform: 'instagram', format: 'reel', caption: String(parsed.instagramReelCaption || idea).slice(0, 2200) },
          linkedinPost: { platform: 'linkedin', format: 'post', body: String(parsed.linkedinPost || idea).slice(0, 3000) },
          whatsappDraft: { platform: 'whatsapp', format: 'broadcast', text: String(parsed.whatsappDraft || idea).slice(0, 1000) }
        },
        creditsCharged: charge.charged || 0
      };
    } catch (err) {
      if (billing && charge.charged > 0) {
        await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: `Pack failed: ${err.message}` }).catch(() => {});
      }
      throw err;
    }
  }

  return {
    CONTENT_MODES,
    generateLinkedInPost,
    repurposeLinkedInToWhatsApp,
    listBrandVoices,
    saveBrandVoice,
    deleteBrandVoice,
    generateMultiPlatformPack
  };
}
