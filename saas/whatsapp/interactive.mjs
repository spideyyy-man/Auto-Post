// Interactive WhatsApp messaging contract: reply buttons, interactive lists, template buttons,
// Meta Cloud Graph API payload builders, graceful Baileys text fallback, and inbound normalizers.
import { fail } from '../security.mjs';

const clean = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) fail(`${label} is required.`);
  if (s.length > max) fail(`${label} must be ${max} characters or fewer.`);
  return s;
};

const cleanId = (raw, fallback) => {
  const s = String(raw ?? fallback).trim().replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 200);
  return s || String(fallback);
};

export function validateInteractiveMessage(input) {
  if (!input || typeof input !== 'object') fail('Interactive message payload is required.');
  const type = input.type === 'list' ? 'list' : input.type === 'button' ? 'button' : '';
  if (!type) fail('Interactive type must be "button" or "list".');
  const bodyText = clean(input.body, 1024, 'Message body', true);
  const headerText = input.header ? clean(input.header, 60, 'Header text') : '';
  const footerText = input.footer ? clean(input.footer, 60, 'Footer text') : '';

  if (type === 'button') {
    const buttons = Array.isArray(input.buttons) ? input.buttons : [];
    if (!buttons.length || buttons.length > 3) fail('Reply buttons require 1 to 3 buttons.');
    const seen = new Set();
    const cleanButtons = buttons.map((b, i) => {
      const id = cleanId(b?.id, `btn_${i + 1}`);
      if (seen.has(id)) fail(`Duplicate button ID: ${id}`);
      seen.add(id);
      const title = clean(b?.title, 20, `Button ${i + 1} title`, true);
      return { id, title };
    });
    return { type: 'button', header: headerText, body: bodyText, footer: footerText, buttons: cleanButtons };
  }

  const buttonText = clean(input.buttonText || 'View options', 20, 'List button label', true);
  const rawSections = Array.isArray(input.sections) ? input.sections : [];
  if (!rawSections.length || rawSections.length > 10) fail('Interactive lists require 1 to 10 sections.');
  let totalRows = 0;
  const seen = new Set();
  const sections = rawSections.map((sec, si) => {
    const title = clean(sec?.title || `Options ${si + 1}`, 24, `Section ${si + 1} title`, true);
    const rows = Array.isArray(sec?.rows) ? sec.rows : [];
    if (!rows.length) fail(`Section "${title}" must contain at least one row.`);
    const cleanRows = rows.map((r, ri) => {
      totalRows++;
      if (totalRows > 10) fail('Interactive lists support at most 10 rows total.');
      const id = cleanId(r?.id, `row_${si + 1}_${ri + 1}`);
      if (seen.has(id)) fail(`Duplicate list row ID: ${id}`);
      seen.add(id);
      const rTitle = clean(r?.title, 24, `Row ${ri + 1} title`, true);
      const description = r?.description ? clean(r.description, 72, `Row ${ri + 1} description`) : '';
      return { id, title: rTitle, ...(description && { description }) };
    });
    return { title, rows: cleanRows };
  });
  return { type: 'list', header: headerText, body: bodyText, footer: footerText, buttonText, sections };
}

export function buildMetaInteractivePayload(to, spec) {
  const valid = validateInteractiveMessage(spec);
  const interactive = valid.type === 'button'
    ? {
        type: 'button',
        ...(valid.header && { header: { type: 'text', text: valid.header } }),
        body: { text: valid.body },
        ...(valid.footer && { footer: { text: valid.footer } }),
        action: {
          buttons: valid.buttons.map(b => ({ type: 'reply', reply: { id: b.id, title: b.title } }))
        }
      }
    : {
        type: 'list',
        ...(valid.header && { header: { type: 'text', text: valid.header } }),
        body: { text: valid.body },
        ...(valid.footer && { footer: { text: valid.footer } }),
        action: {
          button: valid.buttonText,
          sections: valid.sections.map(sec => ({
            title: sec.title,
            rows: sec.rows.map(r => ({
              id: r.id,
              title: r.title,
              ...(r.description && { description: r.description })
            }))
          }))
        }
      };
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive
  };
}

export function buildTemplateButtonComponents(buttons = []) {
  if (!Array.isArray(buttons) || !buttons.length) return [];
  return buttons.map((b, index) => {
    const subType = b?.type === 'url' ? 'url' : 'quick_reply';
    if (subType === 'url') {
      return { type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: String(b.value || '').slice(0, 200) }] };
    }
    return { type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: cleanId(b.id || b.payload, `tpl_btn_${index}`) }] };
  });
}

export function renderInteractiveFallbackText(spec) {
  const valid = validateInteractiveMessage(spec);
  const lines = [];
  if (valid.header) lines.push(valid.header);
  lines.push(valid.body);
  lines.push('');
  if (valid.type === 'button') {
    valid.buttons.forEach((b, i) => lines.push(`${i + 1}. ${b.title}`));
  } else {
    let idx = 1;
    for (const sec of valid.sections) {
      lines.push(`[${sec.title}]`);
      for (const row of sec.rows) {
        lines.push(`${idx++}. ${row.title}${row.description ? ' — ' + row.description : ''}`);
      }
    }
  }
  if (valid.footer) lines.push('', valid.footer);
  return {
    text: lines.join('\n').trim(),
    options: valid.type === 'button'
      ? valid.buttons.map((b, i) => ({ id: b.id, title: b.title, index: i + 1 }))
      : valid.sections.flatMap(s => s.rows).map((r, i) => ({ id: r.id, title: r.title, index: i + 1 }))
  };
}

export function extractInteractiveFromMetaMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.type === 'interactive') {
    const br = msg.interactive?.button_reply;
    if (br?.id || br?.title) {
      return { kind: 'button_reply', selectedOptionId: String(br.id || ''), selectedOptionTitle: String(br.title || ''), text: String(br.title || br.id || '') };
    }
    const lr = msg.interactive?.list_reply;
    if (lr?.id || lr?.title) {
      return { kind: 'list_reply', selectedOptionId: String(lr.id || ''), selectedOptionTitle: String(lr.title || ''), text: String(lr.title || lr.id || '') };
    }
  }
  if (msg.type === 'button' && (msg.button?.payload || msg.button?.text)) {
    return {
      kind: 'template_button',
      selectedOptionId: String(msg.button.payload || ''),
      selectedOptionTitle: String(msg.button.text || ''),
      text: String(msg.button.text || msg.button.payload || '')
    };
  }
  return null;
}

export function extractInteractiveFromBaileysMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const br = message.buttonsResponseMessage;
  if (br) {
    return {
      kind: 'button_reply',
      selectedOptionId: String(br.selectedButtonId || ''),
      selectedOptionTitle: String(br.selectedDisplayText || ''),
      text: String(br.selectedDisplayText || br.selectedButtonId || '')
    };
  }
  const lr = message.listResponseMessage;
  if (lr) {
    return {
      kind: 'list_reply',
      selectedOptionId: String(lr.singleSelectReply?.selectedRowId || ''),
      selectedOptionTitle: String(lr.title || ''),
      text: String(lr.title || lr.singleSelectReply?.selectedRowId || '')
    };
  }
  return null;
}

export function matchInteractiveSelection(options = [], { selectedOptionId = '', text = '' } = {}) {
  if (!Array.isArray(options) || !options.length) return null;
  if (selectedOptionId) {
    const exact = options.find(o => String(o.id || '') === String(selectedOptionId));
    if (exact) return exact;
  }
  const plain = String(text || '').trim().toLowerCase();
  if (!plain) return null;
  const numMatch = /^(\d+)[.)\s]*$/.exec(plain);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (options[idx]) return options[idx];
  }
  return options.find(o => String(o.id || '').toLowerCase() === plain || String(o.title || o.label || '').toLowerCase() === plain) || null;
}

export const PROVIDER_CAPABILITIES = {
  meta_cloud: {
    official: true,
    nativeButtons: true,
    nativeLists: true,
    templates: true,
    locationMessages: true,
    whatsappFlows: true,
    catalogMessages: true,
    deliveryReceipts: true,
    enforces24hWindow: true,
    maxButtons: 3,
    maxListRows: 10
  },
  baileys: {
    official: false,
    nativeButtons: false,
    nativeLists: false,
    templates: false,
    locationMessages: false,
    whatsappFlows: false,
    catalogMessages: false,
    deliveryReceipts: false,
    enforces24hWindow: false,
    fallbackTextForInteractive: true
  }
};

// Official WhatsApp Cloud API: Location, Location Request, Flows, and Catalog/Product message builders.
export function buildLocationMessage(to, { latitude, longitude, name = '', address = '' } = {}) {
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) fail('Valid latitude (-90 to 90) is required.');
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) fail('Valid longitude (-180 to 180) is required.');
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'location',
    location: {
      latitude: lat,
      longitude: lon,
      ...(name ? { name: clean(name, 100, 'Location name') } : {}),
      ...(address ? { address: clean(address, 200, 'Location address') } : {})
    }
  };
}

export function buildLocationRequestMessage(to, bodyText) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'location_request_message',
      body: { text: clean(bodyText || 'Please share your location.', 1024, 'Body text', true) },
      action: { name: 'send_location' }
    }
  };
}

export function buildFlowMessage(to, { body, ctaText = 'Open Form', flowId, flowToken = '', screen = '', mode = 'published', data = null, header = '', footer = '' } = {}) {
  const cleanFlowId = clean(flowId, 120, 'Published WhatsApp Flow ID', true);
  const safeMode = mode === 'draft' ? 'draft' : 'published';
  const payload = {
    type: 'flow',
    ...(header ? { header: { type: 'text', text: clean(header, 60, 'Header text') } } : {}),
    body: { text: clean(body, 1024, 'Body text', true) },
    ...(footer ? { footer: { text: clean(footer, 60, 'Footer text') } } : {}),
    action: {
      name: 'flow',
      parameters: {
        flow_message_version: '3',
        flow_id: cleanFlowId,
        flow_cta: clean(ctaText, 20, 'Flow CTA', true),
        flow_action: 'navigate',
        mode: safeMode,
        ...(flowToken ? { flow_token: clean(flowToken, 200, 'Flow token') } : {}),
        ...(screen ? { flow_action_payload: { screen: clean(screen, 80, 'Flow screen'), ...(data && typeof data === 'object' ? { data } : {}) } } : {})
      }
    }
  };
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive', interactive: payload };
}

export function buildCatalogProductMessage(to, { catalogId, productRetailerId, body = '', footer = '' } = {}) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'product',
      ...(body ? { body: { text: clean(body, 1024, 'Body text') } } : {}),
      ...(footer ? { footer: { text: clean(footer, 60, 'Footer text') } } : {}),
      action: {
        catalog_id: clean(catalogId, 120, 'Meta Commerce Catalog ID', true),
        product_retailer_id: clean(productRetailerId, 120, 'Product Retailer ID', true)
      }
    }
  };
}

export function buildCatalogProductListMessage(to, { catalogId, header, body, footer = '', sections = [] } = {}) {
  if (!Array.isArray(sections) || !sections.length || sections.length > 10) fail('Product list requires 1 to 10 sections.');
  let count = 0;
  const cleanSections = sections.map((sec, si) => {
    const items = Array.isArray(sec?.productRetailerIds || sec?.product_items) ? (sec.productRetailerIds || sec.product_items) : [];
    if (!items.length) fail(`Product section ${si + 1} needs at least one product retailer ID.`);
    const product_items = items.map(it => {
      count++;
      if (count > 30) fail('WhatsApp product lists allow at most 30 products.');
      return { product_retailer_id: clean(typeof it === 'string' ? it : it?.product_retailer_id, 120, 'Product Retailer ID', true) };
    });
    return { title: clean(sec?.title || `Products ${si + 1}`, 24, `Section ${si + 1} title`, true), product_items };
  });
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'product_list',
      header: { type: 'text', text: clean(header || 'Featured Products', 60, 'Header text', true) },
      body: { text: clean(body, 1024, 'Body text', true) },
      ...(footer ? { footer: { text: clean(footer, 60, 'Footer text') } } : {}),
      action: { catalog_id: clean(catalogId, 120, 'Meta Commerce Catalog ID', true), sections: cleanSections }
    }
  };
}

export function renderRichFallbackText(spec = {}) {
  if (spec.type === 'button' || spec.type === 'list') return renderInteractiveFallbackText(spec).text;
  if (spec.type === 'location') {
    return [spec.name, spec.address, `https://maps.google.com/?q=${spec.latitude},${spec.longitude}`].filter(Boolean).join('\n');
  }
  if (spec.type === 'location_request_message') return `${spec.body || 'Please share your location.'} (Share via WhatsApp location pin)`;
  if (spec.type === 'flow') return `${spec.body || 'Form available'}\n[Flow: ${spec.ctaText || 'Open Form'} — requires official WhatsApp Cloud API]`;
  if (spec.type === 'product' || spec.type === 'product_list') return `${spec.body || 'Product catalog update'} (Native catalog card requires official WhatsApp Cloud API)`;
  return String(spec.body || '');
}
