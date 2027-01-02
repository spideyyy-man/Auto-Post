// Multi-tenant CRM & Inbox service: contacts, attributes, tags, conversations, assignment,
// internal team notes, saved replies, interactive/template/media/text messaging, status reconciliation, SSE.
import { randomUUID } from 'node:crypto';
import { fail, validateUpload } from './security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';
import { validateInteractiveMessage } from './whatsapp/interactive.mjs';

const STOP_RE = /^\W*(stop|unsubscribe|opt ?out)\W*$/i;
const START_RE = /^\W*(start|resume)\W*$/i;
const STATUS_RANK = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4, blocked: 4, uncertain: 1, received: 3 };

export function createCrmService({ db, accounts, billing, workspaces, objectStore, events, audit, now = Date.now }) {
  async function ensureContact(workspaceId, accountId, waId, { name = '', phoneNumber = '' } = {}) {
    const cleanWaId = String(waId || '').trim();
    const { rows } = await db.query('SELECT * FROM saas_contacts WHERE account_id = ? AND wa_id = ?', [accountId, cleanWaId]);
    if (rows[0]) {
      if (name && !rows[0].name) {
        await db.query('UPDATE saas_contacts SET name = ?, updated_at = ? WHERE id = ?', [name.slice(0, 120), toDbTime(db, now()), rows[0].id]);
        rows[0].name = name.slice(0, 120);
      }
      return rows[0];
    }
    const id = 'cnt_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_contacts(id, workspace_id, account_id, wa_id, phone_number, name, attributes_json, opted_in, opted_out, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?)`,
      [id, workspaceId, accountId, cleanWaId, phoneNumber || (/^\d+$/.test(cleanWaId) ? cleanWaId : ''), String(name || '').slice(0, 120), toDbBool(db, true), toDbBool(db, false), tsDb, tsDb]
    );
    const { rows: created } = await db.query('SELECT * FROM saas_contacts WHERE id = ?', [id]);
    return created[0];
  }

  async function ensureConversation(workspaceId, accountId, contactId) {
    const { rows } = await db.query('SELECT * FROM saas_conversations WHERE account_id = ? AND contact_id = ?', [accountId, contactId]);
    if (rows[0]) return rows[0];
    const id = 'cnv_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_conversations(id, workspace_id, account_id, contact_id, status, needs_human, unread_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'open', ?, 0, ?, ?)`,
      [id, workspaceId, accountId, contactId, toDbBool(db, false), tsDb, tsDb]
    );
    const { rows: created } = await db.query('SELECT * FROM saas_conversations WHERE id = ?', [id]);
    return created[0];
  }

  async function getContactTags(workspaceId, contactId) {
    const { rows } = await db.query(
      `SELECT t.id, t.name, t.color
       FROM saas_contact_tags ct
       JOIN saas_customer_tags t ON t.id = ct.tag_id
       WHERE ct.workspace_id = ? AND ct.contact_id = ?
       ORDER BY t.name ASC`,
      [workspaceId, contactId]
    );
    return rows;
  }

  async function requireConversation(workspaceId, conversationId) {
    const { rows } = await db.query(
      `SELECT c.*, ct.wa_id, ct.phone_number, ct.name AS contact_name, ct.email AS contact_email,
              ct.attributes_json, ct.opted_out, u.email AS assignee_email
       FROM saas_conversations c
       JOIN saas_contacts ct ON ct.id = c.contact_id
       LEFT JOIN saas_users u ON u.id = c.assignee_user_id
       WHERE c.id = ? AND c.workspace_id = ?`,
      [conversationId, workspaceId]
    );
    if (!rows[0]) fail('Conversation not found.', 404);
    return rows[0];
  }

  async function listConversations(ctx, { accountId = '', status = '', assigneeId = '', tag = '', search = '', unreadOnly = false, limit = 100 } = {}) {
    requirePermission(ctx, 'crm:read');
    const wsId = ctx.workspace.id;
    const where = ['c.workspace_id = ?'];
    const params = [wsId];
    if (accountId) { where.push('c.account_id = ?'); params.push(accountId); }
    if (status && status !== 'all') { where.push('c.status = ?'); params.push(status); }
    if (assigneeId === 'me') { where.push('c.assignee_user_id = ?'); params.push(ctx.user.id); }
    else if (assigneeId === 'unassigned') { where.push('c.assignee_user_id IS NULL'); }
    else if (assigneeId) { where.push('c.assignee_user_id = ?'); params.push(assigneeId); }
    if (unreadOnly) { where.push('(c.unread_count > 0 OR c.needs_human = ?)'); params.push(toDbBool(db, true)); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 100)));

    const { rows } = await db.query(
      `SELECT c.*, ct.wa_id, ct.phone_number, ct.name AS contact_name, ct.attributes_json, ct.opted_out,
              u.email AS assignee_email, a.display_name AS account_name, a.provider AS account_provider
       FROM saas_conversations c
       JOIN saas_contacts ct ON ct.id = c.contact_id
       JOIN saas_whatsapp_accounts a ON a.id = c.account_id
       LEFT JOIN saas_users u ON u.id = c.assignee_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY coalesce(c.last_message_at, c.updated_at) DESC
       LIMIT ?`,
      params
    );

    const results = [];
    const q = String(search || '').trim().toLowerCase();
    const tagLower = String(tag || '').trim().toLowerCase();
    for (const r of rows) {
      const tags = await getContactTags(wsId, r.contact_id);
      if (tagLower && !tags.some(t => t.name.toLowerCase() === tagLower)) continue;
      const displayName = r.contact_name || (r.phone_number ? '+' + r.phone_number : r.wa_id);
      if (q && !`${displayName} ${r.wa_id} ${r.last_message_preview} ${tags.map(t => t.name).join(' ')}`.toLowerCase().includes(q)) continue;
      results.push({
        id: r.id,
        accountId: r.account_id,
        accountName: r.account_name,
        accountProvider: r.account_provider,
        contactId: r.contact_id,
        waId: r.wa_id,
        name: displayName,
        phoneNumber: r.phone_number || '',
        status: r.status,
        assigneeUserId: r.assignee_user_id || null,
        assigneeEmail: r.assignee_email || '',
        needsHuman: asBool(r.needs_human),
        needsReason: r.needs_reason || '',
        optedOut: asBool(r.opted_out),
        automationPausedUntil: asMs(r.automation_paused_until),
        unreadCount: Number(r.unread_count || 0),
        lastMessagePreview: r.last_message_preview || '',
        lastMessageDirection: r.last_message_direction || '',
        lastMessageAt: asMs(r.last_message_at ?? r.updated_at),
        attributes: asJson(r.attributes_json, {}),
        tags
      });
    }
    return { conversations: results };
  }

  async function getConversation(ctx, conversationId, { markRead = true } = {}) {
    requirePermission(ctx, 'crm:read');
    const wsId = ctx.workspace.id;
    const conv = await requireConversation(wsId, conversationId);
    if (markRead && Number(conv.unread_count || 0) > 0) {
      await db.query('UPDATE saas_conversations SET unread_count = 0 WHERE id = ? AND workspace_id = ?', [conversationId, wsId]);
    }
    const [{ rows: msgs }, { rows: notes }, tags] = await Promise.all([
      db.query(
        'SELECT * FROM saas_messages WHERE conversation_id = ? AND workspace_id = ? ORDER BY created_at ASC LIMIT 200',
        [conversationId, wsId]
      ),
      db.query(
        `SELECT n.id, n.body, n.author_user_id AS authorUserId, u.email AS authorEmail, n.created_at AS createdAt
         FROM saas_conversation_notes n
         LEFT JOIN saas_users u ON u.id = n.author_user_id
         WHERE n.conversation_id = ? AND n.workspace_id = ?
         ORDER BY n.created_at DESC`,
        [conversationId, wsId]
      ),
      getContactTags(wsId, conv.contact_id)
    ]);
    return {
      conversation: {
        id: conv.id,
        accountId: conv.account_id,
        contactId: conv.contact_id,
        waId: conv.wa_id,
        name: conv.contact_name || (conv.phone_number ? '+' + conv.phone_number : conv.wa_id),
        phoneNumber: conv.phone_number || '',
        email: conv.contact_email || '',
        status: conv.status,
        assigneeUserId: conv.assignee_user_id || null,
        assigneeEmail: conv.assignee_email || '',
        needsHuman: asBool(conv.needs_human),
        needsReason: conv.needs_reason || '',
        optedOut: asBool(conv.opted_out),
        automationPausedUntil: asMs(conv.automation_paused_until),
        attributes: asJson(conv.attributes_json, {}),
        tags
      },
      messages: msgs.map(m => ({
        id: m.id,
        providerMessageId: m.provider_message_id || '',
        direction: m.direction,
        messageType: m.message_type,
        body: m.body,
        media: asJson(m.media_json, null),
        interactive: asJson(m.interactive_json, null),
        template: asJson(m.template_json, null),
        selectedOptionId: m.selected_option_id || '',
        selectedOptionTitle: m.selected_option_title || '',
        isAuto: asBool(m.is_auto),
        status: m.status,
        statusError: m.status_error || '',
        creditsCharged: Number(m.credits_charged || 0),
        createdAt: asMs(m.created_at)
      })),
      notes: notes.map(n => ({
        id: n.id,
        body: n.body,
        authorUserId: n.authorUserId || n.authoruserid || null,
        authorEmail: n.authorEmail || n.authoremail || '',
        createdAt: asMs(n.createdAt ?? n.createdat)
      }))
    };
  }

  async function updateConversation(ctx, conversationId, input = {}) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const conv = await requireConversation(wsId, conversationId);
    const tsDb = toDbTime(db, now());
    if (input.status !== undefined) {
      if (!['open', 'pending', 'resolved', 'snoozed'].includes(input.status)) fail('Invalid conversation status.');
      await db.query('UPDATE saas_conversations SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [input.status, tsDb, conversationId, wsId]);
    }
    if (input.assigneeUserId !== undefined) {
      if (input.assigneeUserId) await workspaces.assertMemberInWorkspace(wsId, input.assigneeUserId);
      await db.query('UPDATE saas_conversations SET assignee_user_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [input.assigneeUserId || null, tsDb, conversationId, wsId]);
    }
    if (input.needsHuman !== undefined) {
      await db.query('UPDATE saas_conversations SET needs_human = ?, needs_reason = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [toDbBool(db, input.needsHuman), input.needsHuman ? String(input.needsReason || conv.needs_reason || 'Needs review') : '', tsDb, conversationId, wsId]);
    }
    if (input.pauseAutomation === true) {
      await db.query('UPDATE saas_conversations SET automation_paused_until = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [toDbTime(db, now() + 12 * 3_600_000), tsDb, conversationId, wsId]);
    } else if (input.pauseAutomation === false) {
      await db.query('UPDATE saas_conversations SET automation_paused_until = NULL, needs_human = ?, needs_reason = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [toDbBool(db, false), '', tsDb, conversationId, wsId]);
    }
    events.publish(wsId, 'conversation.updated', { conversationId });
    return getConversation(ctx, conversationId, { markRead: false });
  }

  async function addNote(ctx, conversationId, body) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    await requireConversation(wsId, conversationId);
    const clean = String(body || '').trim();
    if (!clean || clean.length > 2000) fail('Note must be 1 to 2,000 characters.');
    const id = 'note_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      'INSERT INTO saas_conversation_notes(id, workspace_id, conversation_id, author_user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, wsId, conversationId, ctx.user.id, clean, toDbTime(db, now())]
    );
    events.publish(wsId, 'conversation.note', { conversationId, noteId: id });
    return { id, body: clean, authorEmail: ctx.user.email, createdAt: now() };
  }

  async function updateContactAttributes(ctx, contactId, { name, email, attributes, optedOut } = {}) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT * FROM saas_contacts WHERE id = ? AND workspace_id = ?', [contactId, wsId]);
    if (!rows[0]) fail('Contact not found.', 404);
    const currentAttrs = asJson(rows[0].attributes_json, {});
    const mergedAttrs = attributes && typeof attributes === 'object' ? { ...currentAttrs, ...attributes } : currentAttrs;
    await db.query(
      `UPDATE saas_contacts SET name = ?, email = ?, attributes_json = ?, opted_out = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [
        name !== undefined ? String(name).trim().slice(0, 120) : rows[0].name,
        email !== undefined ? String(email).trim().slice(0, 160) : rows[0].email,
        toDbJson(db, mergedAttrs),
        optedOut !== undefined ? toDbBool(db, optedOut) : rows[0].opted_out,
        toDbTime(db, now()), contactId, wsId
      ]
    );
    return { ok: true, contactId, attributes: mergedAttrs };
  }

  async function listTags(ctx, accountId = null) {
    requirePermission(ctx, 'crm:read');
    const wsId = ctx.workspace.id;
    const params = [wsId];
    const extra = accountId ? ' AND (t.account_id = ? OR t.account_id IS NULL)' : '';
    if (accountId) params.push(accountId);
    const { rows } = await db.query(
      `SELECT t.id, t.account_id AS accountId, t.name, t.color, t.description,
              (SELECT count(*) FROM saas_contact_tags ct WHERE ct.tag_id = t.id) AS count
       FROM saas_customer_tags t
       WHERE t.workspace_id = ?${extra}
       ORDER BY t.name ASC`,
      params
    );
    return { tags: rows.map(r => ({ ...r, count: Number(r.count || 0) })) };
  }

  async function createTag(ctx, { accountId = null, name, color = 'teal', description = '' } = {}) {
    requirePermission(ctx, 'crm:manage');
    const wsId = ctx.workspace.id;
    if (accountId) await accounts.requireAccount(wsId, accountId);
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ');
    if (!cleanName || cleanName.length > 30) fail('Tag name needs 1 to 30 characters.');
    const safeColor = ['teal', 'blue', 'amber', 'rose', 'purple', 'slate', 'green'].includes(color) ? color : 'teal';
    const id = 'tag_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      'INSERT INTO saas_customer_tags(id, workspace_id, account_id, name, color, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, wsId, accountId || null, cleanName, safeColor, String(description || '').slice(0, 120), tsDb, tsDb]
    );
    return { id, name: cleanName, color: safeColor, description: String(description || '').slice(0, 120) };
  }

  async function deleteTag(ctx, tagId) {
    requirePermission(ctx, 'crm:manage');
    const { rowCount } = await db.query('DELETE FROM saas_customer_tags WHERE id = ? AND workspace_id = ?', [tagId, ctx.workspace.id]);
    if (!rowCount) fail('Tag not found.', 404);
    return { ok: true };
  }

  async function setContactTags(ctx, contactId, tagNames = []) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT id, account_id FROM saas_contacts WHERE id = ? AND workspace_id = ?', [contactId, wsId]);
    if (!rows[0]) fail('Contact not found.', 404);
    const accId = rows[0].account_id;
    const cleanNames = [...new Set((Array.isArray(tagNames) ? tagNames : []).map(t => String(t || '').trim().slice(0, 30)).filter(Boolean))].slice(0, 20);
    await db.query('DELETE FROM saas_contact_tags WHERE workspace_id = ? AND contact_id = ?', [wsId, contactId]);
    const tsDb = toDbTime(db, now());
    for (const name of cleanNames) {
      const { rows: existing } = await db.query(
        'SELECT id FROM saas_customer_tags WHERE workspace_id = ? AND lower(name) = lower(?) AND (account_id = ? OR account_id IS NULL) LIMIT 1',
        [wsId, name, accId]
      );
      let tagId = existing[0]?.id;
      if (!tagId) {
        tagId = 'tag_' + randomUUID().replace(/-/g, '').slice(0, 16);
        await db.query(
          'INSERT INTO saas_customer_tags(id, workspace_id, account_id, name, color, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [tagId, wsId, accId, name, 'teal', '', tsDb, tsDb]
        );
      }
      await db.query(
        'INSERT INTO saas_contact_tags(workspace_id, contact_id, tag_id, assigned_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
        [wsId, contactId, tagId, tsDb]
      );
    }
    return { ok: true, tags: await getContactTags(wsId, contactId) };
  }

  async function listSavedReplies(ctx) {
    requirePermission(ctx, 'crm:read');
    const { rows } = await db.query(
      'SELECT id, account_id AS accountId, title, shortcut, body FROM saas_saved_replies WHERE workspace_id = ? ORDER BY updated_at DESC',
      [ctx.workspace.id]
    );
    return { replies: rows };
  }

  async function createSavedReply(ctx, { accountId = null, title = '', shortcut = '', body } = {}) {
    requirePermission(ctx, 'crm:reply');
    const cleanBody = String(body || '').trim();
    if (!cleanBody || cleanBody.length > 2000) fail('Saved reply needs 1 to 2,000 characters.');
    const id = 'rep_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      'INSERT INTO saas_saved_replies(id, workspace_id, account_id, title, shortcut, body, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, ctx.workspace.id, accountId || null, String(title || cleanBody.slice(0, 32)).slice(0, 80), String(shortcut || '').slice(0, 40), cleanBody, ctx.user.id, tsDb, tsDb]
    );
    return listSavedReplies(ctx);
  }

  async function deleteSavedReply(ctx, id) {
    requirePermission(ctx, 'crm:reply');
    await db.query('DELETE FROM saas_saved_replies WHERE id = ? AND workspace_id = ?', [id, ctx.workspace.id]);
    return { ok: true };
  }

  // Unified outbound message sending (manual, automation, AI, campaign) with atomic credit charging & refund.
  async function sendMessageInternal({
    workspaceId,
    accountId,
    conversationId = null,
    to = '',
    text = '',
    media = null,
    template = null,
    interactive = null,
    senderUserId = null,
    isAuto = false,
    idempotencyKey = null
  }) {
    const acc = await accounts.requireAccount(workspaceId, accountId);
    let conv = null;
    let contact = null;
    if (conversationId) {
      conv = await requireConversation(workspaceId, conversationId);
      contact = { id: conv.contact_id, wa_id: conv.wa_id, phone_number: conv.phone_number, last_inbound_at: conv.last_inbound_at, opted_out: conv.opted_out };
    } else {
      const recipient = String(to || '').replace(/\D+/g, '');
      if (!/^[1-9]\d{6,14}$/.test(recipient)) fail('Valid recipient phone number with country code is required.');
      contact = await ensureContact(workspaceId, accountId, recipient, { phoneNumber: recipient });
      conv = await ensureConversation(workspaceId, accountId, contact.id);
    }

    const idemKey = idempotencyKey || 'msg:' + randomUUID();
    const { rows: dup } = await db.query('SELECT * FROM saas_messages WHERE workspace_id = ? AND idempotency_key = ?', [workspaceId, idemKey]);
    if (dup[0]) {
      return { duplicate: true, message: dup[0], state: dup[0].status === 'failed' || dup[0].status === 'blocked' ? 'blocked' : 'accepted', messageId: dup[0].provider_message_id || dup[0].id };
    }

    let messageType = 'text';
    let category = acc.provider === 'meta_cloud' ? (isAuto ? 'automation_reply' : 'service_reply') : (isAuto ? 'automation_reply' : 'text');
    let validInteractive = null;
    let preview = String(text || '').trim();
    if (template) {
      messageType = 'template';
      category = `template_${template.category || 'utility'}`;
      preview = `[Template: ${template.name}]`;
    } else if (interactive) {
      validInteractive = validateInteractiveMessage(interactive);
      messageType = 'interactive';
      category = 'interactive';
      preview = validInteractive.body;
    } else if (media) {
      messageType = 'media';
      category = 'media';
      if (media.base64Data) {
        const validated = validateUpload({ name: media.name, mimeType: media.mimeType, base64Data: media.base64Data, kind: 'media' });
        const stored = await objectStore.putObject(workspaceId, `media/${accountId}/${randomUUID()}-${validated.name}`, validated.bytes, validated.mimeType);
        media = { kind: media.kind || (validated.mimeType.startsWith('image/') ? 'image' : validated.mimeType.startsWith('video/') ? 'video' : validated.mimeType.startsWith('audio/') ? 'audio' : 'document'), name: validated.name, mimeType: validated.mimeType, size: validated.bytes.length, storageKey: stored.key };
      }
      preview = preview || `[${media.kind || 'media'}] ${media.name || ''}`.trim();
    } else if (!preview) {
      fail('Message text cannot be empty.');
    }

    let charge = { charged: 0, txKey: null };
    if (billing) {
      charge = await billing.chargeForMessage({
        workspaceId,
        accountId,
        provider: acc.provider,
        category,
        idempotencyKey: idemKey,
        referenceId: conv.id
      });
    }

    const sendRes = await accounts.sendProviderMessage(workspaceId, accountId, {
      to: contact.phone_number || contact.wa_id,
      text: String(text || ''),
      media,
      template,
      interactive: validInteractive,
      lastInboundAt: asMs(conv.last_inbound_at ?? contact.last_inbound_at)
    });

    const msgId = 'msg_' + randomUUID().replace(/-/g, '').slice(0, 18);
    const tsDb = toDbTime(db, now());
    const finalStatus = sendRes.state === 'accepted' ? 'sent' : sendRes.state === 'uncertain' ? 'uncertain' : 'blocked';

    if (finalStatus === 'blocked' && billing && charge.charged > 0) {
      await billing.refundMessageCharge({
        workspaceId,
        accountId,
        idempotencyKey: idemKey,
        credits: charge.charged,
        reason: sendRes.detail || 'Provider rejected send'
      });
      charge.charged = 0;
    }

    await db.query(
      `INSERT INTO saas_messages(
         id, workspace_id, account_id, conversation_id, contact_id, provider_message_id, idempotency_key,
         direction, message_type, body, media_json, interactive_json, template_json,
         sender_user_id, is_auto, status, status_error, credits_charged, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msgId, workspaceId, accountId, conv.id, contact.id, sendRes.messageId || '', idemKey,
        messageType, String(sendRes.fallbackText || text || preview).slice(0, 4000),
        media ? toDbJson(db, media) : null,
        validInteractive ? toDbJson(db, validInteractive) : null,
        template ? toDbJson(db, template) : null,
        senderUserId, toDbBool(db, isAuto), finalStatus, String(sendRes.detail || '').slice(0, 300),
        charge.charged, tsDb, tsDb
      ]
    );
    if (finalStatus === 'sent' || finalStatus === 'uncertain') {
      await db.query(
        `UPDATE saas_conversations SET last_message_preview = ?, last_message_direction = 'out', last_message_at = ?, unread_count = 0, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [preview.slice(0, 200), tsDb, tsDb, conv.id, workspaceId]
      );
      await db.query('UPDATE saas_contacts SET last_outbound_at = ?, updated_at = ? WHERE id = ?', [tsDb, tsDb, contact.id]);
    }
    events.publish(workspaceId, 'message.outbound', { conversationId: conv.id, messageId: msgId, status: finalStatus });
    return {
      state: sendRes.state,
      detail: sendRes.detail || '',
      retryable: Boolean(sendRes.retryable),
      id: msgId,
      messageId: sendRes.messageId || msgId,
      conversationId: conv.id,
      creditsCharged: charge.charged
    };
  }

  async function sendFromApi(ctx, input = {}) {
    requirePermission(ctx, 'crm:reply');
    const out = await sendMessageInternal({
      workspaceId: ctx.workspace.id,
      accountId: input.accountId || (input.conversationId ? (await requireConversation(ctx.workspace.id, input.conversationId)).account_id : ''),
      conversationId: input.conversationId || null,
      to: input.to || '',
      text: input.text || '',
      media: input.media || null,
      template: input.template || null,
      interactive: input.interactive || null,
      senderUserId: ctx.user.id,
      isAuto: false,
      idempotencyKey: input.idempotencyKey || null
    });
    if (out.state === 'blocked') fail(out.detail || 'Message blocked.', 400);
    return out;
  }

  // Inbound webhook ingestion invoked strictly by trusted provider webhook handler.
  async function ingestInboundMessage(evt) {
    const contact = await ensureContact(evt.workspaceId, evt.accountId, evt.waId, { name: evt.name || '' });
    const conv = await ensureConversation(evt.workspaceId, evt.accountId, contact.id);
    const { rows: dup } = await db.query(
      'SELECT id FROM saas_messages WHERE account_id = ? AND provider_message_id = ?',
      [evt.accountId, evt.providerMessageId]
    );
    if (dup.length) return { duplicate: true, conversationId: conv.id };

    const msgId = 'msg_' + randomUUID().replace(/-/g, '').slice(0, 18);
    const tsDb = toDbTime(db, evt.at || now());
    await db.query(
      `INSERT INTO saas_messages(
         id, workspace_id, account_id, conversation_id, contact_id, provider_message_id,
         direction, message_type, body, media_json, selected_option_id, selected_option_title,
         is_auto, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, ?, 'received', ?, ?)`,
      [
        msgId, evt.workspaceId, evt.accountId, conv.id, contact.id, evt.providerMessageId,
        evt.messageType || 'text', String(evt.text || '').slice(0, 4000),
        evt.media ? toDbJson(db, evt.media) : null,
        String(evt.selectedOptionId || '').slice(0, 200),
        String(evt.selectedOptionTitle || '').slice(0, 200),
        toDbBool(db, false), tsDb, tsDb
      ]
    );
    await db.query(
      `UPDATE saas_conversations
       SET unread_count = unread_count + 1, last_message_preview = ?, last_message_direction = 'in',
           last_message_at = ?, last_inbound_id = ?, last_inbound_at = ?, updated_at = ?
       WHERE id = ?`,
      [String(evt.text || '').slice(0, 200), tsDb, msgId, tsDb, tsDb, conv.id]
    );
    await db.query('UPDATE saas_contacts SET last_inbound_at = ?, updated_at = ? WHERE id = ?', [tsDb, tsDb, contact.id]);

    if (STOP_RE.test(evt.text || '')) {
      await db.query('UPDATE saas_contacts SET opted_out = ?, opted_out_reason = ?, updated_at = ? WHERE id = ?', [toDbBool(db, true), 'Customer sent STOP', tsDb, contact.id]);
    } else if (START_RE.test(evt.text || '')) {
      await db.query('UPDATE saas_contacts SET opted_out = ?, opted_out_reason = ?, updated_at = ? WHERE id = ?', [toDbBool(db, false), '', tsDb, contact.id]);
    }

    events.publish(evt.workspaceId, 'message.inbound', {
      conversationId: conv.id,
      messageId: msgId,
      accountId: evt.accountId
    });
    return {
      duplicate: false,
      workspaceId: evt.workspaceId,
      accountId: evt.accountId,
      conversationId: conv.id,
      contactId: contact.id,
      messageId: msgId,
      text: evt.text,
      selectedOptionId: evt.selectedOptionId || '',
      selectedOptionTitle: evt.selectedOptionTitle || ''
    };
  }

  async function reconcileStatusUpdate({ workspaceId, accountId, providerMessageId, status, errorDetail = '', at }) {
    const cleanStatus = ['sent', 'delivered', 'read', 'failed'].includes(status) ? status : 'sent';
    const tsDb = toDbTime(db, at || now());
    const { rows: msgs } = await db.query(
      'SELECT id, status FROM saas_messages WHERE workspace_id = ? AND account_id = ? AND provider_message_id = ?',
      [workspaceId, accountId, providerMessageId]
    );
    const msg = msgs[0];
    if (msg) {
      const nextRank = STATUS_RANK[cleanStatus] ?? 0;
      const prevRank = STATUS_RANK[msg.status] ?? 0;
      if (nextRank >= prevRank || cleanStatus === 'failed') {
        await db.query(
          'UPDATE saas_messages SET status = ?, status_error = ?, updated_at = ? WHERE id = ?',
          [cleanStatus, String(errorDetail || '').slice(0, 300), tsDb, msg.id]
        );
      }
      await db.query(
        'INSERT INTO saas_message_status_events(id, workspace_id, account_id, message_id, provider_message_id, status, error_detail, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ['ste_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, accountId, msg.id, providerMessageId, cleanStatus, String(errorDetail || '').slice(0, 300), tsDb, tsDb]
      );
    }

    // Reconcile campaign recipient delivery/read/failed funnel counters too.
    const { rows: recRows } = await db.query(
      'SELECT id, campaign_id, status FROM saas_campaign_recipients WHERE workspace_id = ? AND provider_message_id = ?',
      [workspaceId, providerMessageId]
    );
    const rec = recRows[0];
    if (rec) {
      if (cleanStatus === 'delivered' && rec.status === 'sent') {
        await db.query(`UPDATE saas_campaign_recipients SET status = 'delivered', delivered_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, rec.id]);
        await db.query('UPDATE saas_campaigns SET delivered_count = delivered_count + 1, updated_at = ? WHERE id = ?', [tsDb, rec.campaign_id]);
      } else if (cleanStatus === 'read' && ['sent', 'delivered'].includes(rec.status)) {
        const addDeliv = rec.status === 'sent' ? 1 : 0;
        await db.query(`UPDATE saas_campaign_recipients SET status = 'read', delivered_at = coalesce(delivered_at, ?), read_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, tsDb, rec.id]);
        await db.query('UPDATE saas_campaigns SET delivered_count = delivered_count + ?, read_count = read_count + 1, updated_at = ? WHERE id = ?', [addDeliv, tsDb, rec.campaign_id]);
      } else if (cleanStatus === 'failed' && rec.status !== 'failed') {
        await db.query(`UPDATE saas_campaign_recipients SET status = 'failed', error_detail = ?, updated_at = ? WHERE id = ?`, [String(errorDetail || '').slice(0, 300), tsDb, rec.id]);
        await db.query('UPDATE saas_campaigns SET failed_count = failed_count + 1, updated_at = ? WHERE id = ?', [tsDb, rec.campaign_id]);
      }
    }
    events.publish(workspaceId, 'message.status', { providerMessageId, status: cleanStatus });
  }

  return {
    ensureContact,
    ensureConversation,
    getContactTags,
    requireConversation,
    listConversations,
    getConversation,
    updateConversation,
    addNote,
    updateContactAttributes,
    listTags,
    createTag,
    deleteTag,
    setContactTags,
    listSavedReplies,
    createSavedReply,
    deleteSavedReply,
    sendMessageInternal,
    sendFromApi,
    ingestInboundMessage,
    reconcileStatusUpdate
  };
}
