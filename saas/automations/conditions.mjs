// Unified Automation Studio condition evaluator.
// Reuses workers/whatsapp/conditions.mjs for core rule semantics and adds platform/media/hours/prior-run checks.
import { evaluateCondition as evalWaCondition } from '../../workers/whatsapp/conditions.mjs';

function inBusinessHours(cfg, nowMs) {
  if (!cfg || !cfg.enabled) return true;
  const d = new Date(nowMs);
  const hour = d.getUTCHours();
  const start = Number(cfg.startHour ?? 0);
  const end = Number(cfg.endHour ?? 24);
  if (start <= end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function evalSingleRule(rule = {}, context = {}, nowMs = Date.now()) {
  const field = String(rule.field || rule.source || '').trim();
  const op = String(rule.operator || 'equals').trim();
  const value = rule.value;

  if (field === 'businessHours' || rule.type === 'business_hours') {
    return inBusinessHours(typeof value === 'object' ? value : { enabled: true, startHour: rule.startHour ?? 9, endHour: rule.endHour ?? 18 }, nowMs);
  }
  if (field === 'excludedKeywords' || op === 'not-any-keyword') {
    const text = String(context.text || context.message || '').toLowerCase();
    const list = Array.isArray(value) ? value : String(value || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return !list.some(k => text.includes(k));
  }
  if (field === 'alreadyTriggered') {
    const actual = Boolean(context.alreadyTriggered);
    return String(actual) === String(value).toLowerCase();
  }
  if (field === 'platform' || field === 'accountId' || field === 'mediaId' || field === 'igMediaId' || field === 'mediaProductType' || field === 'leadStage' || field === 'stage' || field === 'source') {
    const actualVal = context[field] ?? (field === 'leadStage' ? context.stage : undefined) ?? (field === 'mediaId' ? context.igMediaId : undefined);
    const step = { combinator: 'all', rules: [{ source: 'attribute', field: 'val', operator: op, value: String(value ?? '') }] };
    return evalWaCondition(step, { chat: { details: { val: actualVal === undefined || actualVal === null ? '' : String(actualVal) }, tags: context.tags || [] }, messageText: context.text || '', now: nowMs }).matched;
  }
  if (field === 'timeAfterHour' || field === 'timeBeforeHour') {
    const h = new Date(nowMs).getUTCHours();
    return field === 'timeAfterHour' ? h >= Number(value) : h < Number(value);
  }
  if (op === 'has-tag' || op === 'not-has-tag' || field === 'tags') {
    return evalWaCondition({ combinator: 'all', rules: [{ source: 'tag', field: 'tags', operator: op, value: String(value ?? '') }] }, { chat: { tags: context.tags || [] }, messageText: context.text || '', now: nowMs }).matched;
  }
  if (field === 'text' || field === 'message' || field === 'messageContent') {
    return evalWaCondition({ combinator: 'all', rules: [{ source: 'message', field: 'message', operator: op, value: String(value ?? '') }] }, { chat: { tags: context.tags || [] }, messageText: String(context.text || context.message || ''), now: nowMs }).matched;
  }
  // Fallback to attribute lookup on context & context.attributes
  const details = { ...(context.attributes && typeof context.attributes === 'object' ? context.attributes : {}), ...context };
  return evalWaCondition({ combinator: 'all', rules: [{ source: 'attribute', field, operator: op, value: String(value ?? '') }] }, { chat: { details, tags: context.tags || [] }, messageText: String(context.text || context.message || ''), now: nowMs }).matched;
}

export function evaluateStudioConditions(conditions = [], context = {}, { combinator = 'all', nowMs = Date.now() } = {}) {
  const list = Array.isArray(conditions) ? conditions.filter(Boolean) : [];
  if (!list.length) return { matched: true, results: [] };
  const results = list.map(rule => {
    const passed = evalSingleRule(rule, context, nowMs);
    return { field: rule.field || rule.type || '', operator: rule.operator || 'equals', value: rule.value ?? '', passed };
  });
  const matched = combinator === 'any' ? results.some(r => r.passed) : results.every(r => r.passed);
  return { matched, results };
}
