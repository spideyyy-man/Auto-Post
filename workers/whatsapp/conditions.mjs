// Pure condition validation, evaluation, and HTTPS private-host SSRF guards for WhatsApp automations.
// Supports both legacy single-rule conditions and compound AND/OR rules across details, attributes, tags, and message text.

export const CONDITION_OPERATORS = new Set([
  'equals',
  'not-equals',
  'contains',
  'not-contains',
  'starts-with',
  'ends-with',
  'greater-than',
  'greater-or-equal',
  'less-than',
  'less-or-equal',
  'exists',
  'not-exists',
  'has-tag',
  'not-has-tag'
]);

export const CONDITION_SOURCES = new Set(['detail', 'attribute', 'tag', 'message']);

const EXISTENCE_OPS = new Set(['exists', 'not-exists']);
const NUMERIC_OPS = new Set(['greater-than', 'greater-or-equal', 'less-than', 'less-or-equal']);
const TAG_OPS = new Set(['has-tag', 'not-has-tag']);
const FIELD_RE = /^[\p{L}\p{N} _.-]+$/u;

function normalizeRule(rule, fail, words) {
  if (!rule || typeof rule !== 'object') fail('Enter a valid condition rule.');
  const operator = rule.operator ?? 'equals';
  if (!CONDITION_OPERATORS.has(operator)) fail('Choose a valid condition.');

  const rawField = typeof rule.field === 'string' ? rule.field.trim() : '';
  let source = rule.source;
  if (!source) {
    if (TAG_OPS.has(operator) || rawField.toLowerCase() === 'tags') source = 'tag';
    else if (rawField.toLowerCase() === 'message') source = 'message';
    else source = 'detail';
  }
  if (!CONDITION_SOURCES.has(source)) fail('Choose a valid condition source.');

  let field = rawField;
  if (source === 'tag' && !field) field = 'tags';
  else if (source === 'message' && !field) field = 'message';
  else {
    field = words(field, 30, 'The field');
    if (!FIELD_RE.test(field)) fail('Use letters and numbers for the field name.');
  }

  const rawValue = typeof rule.value === 'string'
    ? rule.value.trim().slice(0, 200)
    : rule.value === undefined || rule.value === null
      ? ''
      : String(rule.value).trim().slice(0, 200);
  if (!EXISTENCE_OPS.has(operator) && !rawValue) {
    fail('Enter a value for this condition.');
  }

  return { source, field, operator, value: EXISTENCE_OPS.has(operator) ? '' : rawValue };
}

export function normalizeConditionStep(step, cleanStepsFn, depth, budget, fail, words) {
  if (depth >= 2) fail('Conditions can be nested up to two levels.');
  const combinator = step.combinator === 'any' ? 'any' : 'all';
  if (step.combinator !== undefined && !['all', 'any'].includes(step.combinator)) {
    fail('Condition combinator must be all (AND) or any (OR).');
  }

  let rules;
  if (Array.isArray(step.rules)) {
    if (!step.rules.length || step.rules.length > 10) {
      fail('A condition must have 1 to 10 rules.');
    }
    rules = step.rules.map(r => normalizeRule(r, fail, words));
  } else {
    rules = [normalizeRule({ source: step.source, field: step.field, operator: step.operator, value: step.value }, fail, words)];
  }

  const yes = cleanStepsFn(step.yes ?? [], depth + 1, budget);
  const no = cleanStepsFn(step.no ?? [], depth + 1, budget);

  const normalized = { type: 'condition', combinator, rules, yes, no };
  // Mirror top-level fields for single-rule conditions to preserve compatibility with existing callers/tests.
  if (rules.length === 1) {
    normalized.source = rules[0].source;
    normalized.field = rules[0].field;
    normalized.operator = rules[0].operator;
    normalized.value = rules[0].value;
  }
  return normalized;
}

function detailLookup(details, field) {
  if (!details || typeof details !== 'object') return undefined;
  if (Object.hasOwn(details, field)) return details[field];
  const lower = field.toLowerCase();
  const key = Object.keys(details).find(k => k.toLowerCase() === lower);
  return key !== undefined ? details[key] : undefined;
}

function extractActual(rule, chat, messageText, nowTs) {
  const tags = Array.isArray(chat?.tags) ? chat.tags : [];
  const lower = String(rule.field || '').toLowerCase();

  if (rule.source === 'tag') {
    return tags;
  }
  if (rule.source === 'message') {
    return String(messageText ?? '');
  }
  if (rule.source === 'attribute') {
    if (lower === 'name') return chat?.name || '';
    if (lower === 'phone' || lower === 'id') return chat?.id || '';
    if (lower === 'unread') return Number(chat?.unread ?? 0);
    if (lower === 'paused') return Boolean((chat?.pausedUntil ?? 0) > nowTs);
    if (lower === 'stopped') return Boolean(chat?.stopped);
    if (lower === 'tag_count' || lower === 'tagcount') return tags.length;
    if (lower === 'message_count' || lower === 'messagecount') return Array.isArray(chat?.messages) ? chat.messages.length : 0;
    return detailLookup(chat?.details, rule.field);
  }
  // source === 'detail'
  if (lower === 'name') return chat?.name || '';
  if (lower === 'message') return String(messageText ?? '');
  if (lower === 'tags') return tags;
  if (lower === 'phone') return chat?.id || '';
  return detailLookup(chat?.details, rule.field);
}

function parseFiniteNumber(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return NaN;
  const n = Number(text);
  return Number.isFinite(n) ? n : NaN;
}

function evaluateRule(rule, actual) {
  const op = rule.operator;
  const expected = String(rule.value ?? '').trim();
  const expectedLower = expected.toLocaleLowerCase();

  if (Array.isArray(actual)) {
    const cleanTags = actual.map(t => String(t ?? '').trim().toLocaleLowerCase()).filter(Boolean);
    if (op === 'exists') return cleanTags.length > 0;
    if (op === 'not-exists') return cleanTags.length === 0;
    if (op === 'has-tag' || op === 'equals') return cleanTags.includes(expectedLower);
    if (op === 'not-has-tag' || op === 'not-equals') return !cleanTags.includes(expectedLower);
    if (op === 'contains') return cleanTags.some(t => t.includes(expectedLower));
    if (op === 'not-contains') return !cleanTags.some(t => t.includes(expectedLower));
    if (op === 'starts-with') return cleanTags.some(t => t.startsWith(expectedLower));
    if (op === 'ends-with') return cleanTags.some(t => t.endsWith(expectedLower));
    if (NUMERIC_OPS.has(op)) {
      const left = cleanTags.length;
      const right = parseFiniteNumber(expected);
      if (!Number.isFinite(right)) return false;
      if (op === 'greater-than') return left > right;
      if (op === 'greater-or-equal') return left >= right;
      if (op === 'less-than') return left < right;
      return left <= right;
    }
    return false;
  }

  const present = actual !== undefined && actual !== null && String(actual).trim() !== '';
  if (op === 'exists') return present;
  if (op === 'not-exists') return !present;
  const a = String(actual ?? '').trim();
  const aLower = a.toLocaleLowerCase();
  if (op === 'has-tag') return aLower === expectedLower;
  if (op === 'not-has-tag') return aLower !== expectedLower;
  if (op === 'equals') return aLower === expectedLower;
  if (op === 'not-equals') return aLower !== expectedLower;
  if (op === 'contains') return aLower.includes(expectedLower);
  if (op === 'not-contains') return !aLower.includes(expectedLower);
  if (op === 'starts-with') return aLower.startsWith(expectedLower);
  if (op === 'ends-with') return aLower.endsWith(expectedLower);
  if (NUMERIC_OPS.has(op)) {
    const left = parseFiniteNumber(a);
    const right = parseFiniteNumber(expected);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    if (op === 'greater-than') return left > right;
    if (op === 'greater-or-equal') return left >= right;
    if (op === 'less-than') return left < right;
    return left <= right;
  }
  return false;
}

export function evaluateCondition(step, { chat = {}, messageText = '', now = Date.now() } = {}) {
  const combinator = step.combinator === 'any' ? 'any' : 'all';
  const rules = Array.isArray(step.rules) && step.rules.length
    ? step.rules
    : [{ source: step.source || (TAG_OPS.has(step.operator) ? 'tag' : 'detail'), field: step.field || '', operator: step.operator || 'equals', value: step.value ?? '' }];

  const ruleResults = rules.map(rule => {
    const actual = extractActual(rule, chat, messageText, now);
    const passed = evaluateRule(rule, actual);
    return {
      source: rule.source || 'detail',
      field: rule.field || '',
      operator: rule.operator || 'equals',
      expected: rule.value ?? '',
      actual: Array.isArray(actual) ? actual.join(', ') : String(actual ?? '').slice(0, 120),
      passed
    };
  });

  const matched = combinator === 'any'
    ? ruleResults.some(r => r.passed)
    : ruleResults.every(r => r.passed);

  return { matched, combinator, ruleResults };
}

function parseIpv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some(n => n > 255)) return null;
  return parts;
}

// Blocks private, loopback, and link-local IP literals for external https:// webhook targets (SSRF guard).
export function isBlockedPrivateHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === '::1' || h === '::' || h === '0.0.0.0' || h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.startsWith('fe80:') || h.startsWith('fc00:') || h.startsWith('fd00:') || h.startsWith('fd')) {
    if (h.includes(':')) return true;
  }
  if (h.startsWith('::ffff:')) {
    const mapped = h.slice(7);
    if (parseIpv4(mapped)) return isBlockedPrivateHost(mapped);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isBlockedPrivateHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }
    return true;
  }
  const ip = parseIpv4(h);
  if (ip) {
    const [a, b] = ip;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}
