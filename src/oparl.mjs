// OParl municipal council agenda/paper adapter (early municipal indicators).
// Strictly separated from land sale/auction offers:
// every item is lead_type: 'municipal_agenda_lead', not_an_offer: true, price_eur: null.
// Respects SSRF checks and robots.txt via fetchPublic.

import { validate } from './finance.mjs';
import { fetchPublic, publicURL } from './network.mjs';

const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const OPARL_SCHEMA = object(
  {
    endpoint_url: { type: 'string', minLength: 10, maxLength: 600 },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    modified_since: { type: 'string', pattern: '^(?:|\\d{4}-\\d{2}-\\d{2})$', default: '' },
    max_pages: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    robots_policy: { type: 'string', enum: ['respect', 'observe'], default: 'respect' },
    format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
  },
  ['endpoint_url'],
);

const SOLAR_SIGNAL_RE =
  /\b(?:freiflächen[-\s]?pv|freiflaechen[-\s]?pv|freiflächenphotovoltaik|photovoltaik[-\s]?freiflächen|solarpark|agri[-\s]?pv|agri[-\s]?photovoltaik|sondergebiet\s+(?:photovoltaik|solar|pv)|pv[-\s]?freiflächenanlage)\b/iu;

const BUILDING_SIGNAL_RE =
  /\b(?:grundstücksverkauf(?:s|es)?|grundstuecksverkauf(?:s|es)?|grundstücksveräußerung(?:en)?|baugrundstück(?:s|es|e|en)?|baugrundstueck(?:s|es|e|en)?|baugebiet(?:s|es|e)?|bebauungsplan(?:s|es)?|bebauungspl[äa]ne(?:n)?|b-plan(?:s|es)?|flächennutzungsplan(?:s|es)?|flaechennutzungsplan(?:s|es)?|wohnbauland(?:s|es)?|wohnbaufläche(?:n)?|baulandbeschluss|grundstücksvergabe|vergabe\s+von\s+baugrundstücken|grundstücksangelegenheit(?:en)?|erbbaurecht(?:s|es)?|gemeindeeigene(?:s|r|n)?\s+grundstück(?:e|es)?|garagen(?:h[öo]fe?s?|hofs?|anlage(?:n)?|grundst[üu]ck(?:s|es|e|en)?)?)\b/iu;

const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

function collectText(item) {
  const parts = [];
  if (typeof item?.name === 'string') parts.push(item.name);
  if (typeof item?.title === 'string') parts.push(item.title);
  if (typeof item?.paperType === 'string') parts.push(item.paperType);
  if (typeof item?.reference === 'string') parts.push(item.reference);
  if (typeof item?.resolutionText === 'string') parts.push(item.resolutionText);
  if (typeof item?.result === 'string') parts.push(item.result);
  if (Array.isArray(item?.keyword)) parts.push(item.keyword.join(' '));
  return clean(parts.join(' · '));
}

function extractUrls(item) {
  const urls = [];
  const push = (u) => {
    if (typeof u === 'string' && /^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
  };
  push(item?.web);
  push(item?.id);
  push(item?.mainFile?.accessUrl);
  push(item?.mainFile?.downloadUrl);
  for (const f of item?.auxiliaryFile || []) {
    push(f?.accessUrl);
    push(f?.downloadUrl);
  }
  return urls;
}

function classifyLead(text) {
  const solar = SOLAR_SIGNAL_RE.test(text);
  const building = BUILDING_SIGNAL_RE.test(text);
  if (!solar && !building) return null;
  if (solar && !building) return 'solar';
  if (building && !solar) return 'building';
  // If both match (e.g., "Bebauungsplan Sondergebiet Photovoltaik"), keep solar strictly separated from Bauland!
  return 'solar';
}

function makeLead(item, category, parentMeeting = null, sourceEndpoint = null) {
  const title = clean(item?.name || item?.title || parentMeeting?.name || 'Ratsvorlage / TOP');
  const text = collectText(item);
  const matchedSignals = [];
  for (const m of text.matchAll(new RegExp(SOLAR_SIGNAL_RE.source, 'giu')))
    matchedSignals.push(m[0]);
  for (const m of text.matchAll(new RegExp(BUILDING_SIGNAL_RE.source, 'giu')))
    matchedSignals.push(m[0]);

  return {
    id: String(item?.id || parentMeeting?.id || title),
    lead_type: 'municipal_agenda_lead',
    not_an_offer: true,
    category,
    title,
    oparl_type: String(item?.type || 'unknown'),
    date: item?.date || item?.start || parentMeeting?.start || item?.modified || null,
    reference: item?.reference || item?.number || null,
    meeting_name: parentMeeting?.name || null,
    summary_excerpt: text.slice(0, 500),
    matched_signals: [...new Set(matchedSignals)].slice(0, 8),
    source_url: item?.web || item?.id || parentMeeting?.web || sourceEndpoint || null,
    document_urls: extractUrls(item).slice(0, 10),
    price_eur: null,
    price_kind: 'not_applicable',
    budget_fit: false,
    sale_confirmed: false,
    investment_ready: false,
    legal_facts_verified: false,
    property_applicability_verified: false,
  };
}

export function parseOparlPayload(json, sourceEndpoint = null, { use = 'all' } = {}) {
  const leads = [];
  const seen = new Set();
  const list = Array.isArray(json?.data)
    ? json.data
    : Array.isArray(json)
      ? json
      : json && typeof json === 'object'
        ? [json]
        : [];

  const pushLead = (item, parentMeeting = null) => {
    const text = collectText(item);
    const category = classifyLead(text);
    if (!category) return;
    if (use !== 'all' && category !== use) return;
    const lead = makeLead(item, category, parentMeeting, sourceEndpoint);
    const dedupeKey = `${lead.category}|${lead.id}|${lead.title}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    leads.push(lead);
  };

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    pushLead(entry, null);
    if (Array.isArray(entry.agendaItem)) {
      for (const top of entry.agendaItem) {
        pushLead(top, entry);
        if (top?.consultation?.paper && typeof top.consultation.paper === 'object') {
          pushLead(top.consultation.paper, entry);
        }
      }
    }
    if (Array.isArray(entry.consultation)) {
      for (const c of entry.consultation) {
        if (c && typeof c === 'object') pushLead(c, entry);
      }
    }
  }

  const nextUrl =
    typeof json?.links?.next === 'string' && /^https?:\/\//i.test(json.links.next)
      ? json.links.next
      : typeof json?.paper === 'string' && /^https?:\/\//i.test(json.paper)
        ? json.paper
        : typeof json?.body === 'string' && /^https?:\/\//i.test(json.body)
          ? json.body
          : Array.isArray(json?.body) &&
              typeof json.body[0] === 'string' &&
              /^https?:\/\//i.test(json.body[0])
            ? json.body[0]
            : Array.isArray(json?.data) &&
                typeof json.data.find((d) => typeof d?.paper === 'string')?.paper === 'string' &&
                /^https?:\/\//i.test(json.data.find((d) => typeof d?.paper === 'string').paper)
              ? json.data.find((d) => typeof d?.paper === 'string').paper
              : null;

  return {
    leads,
    building_leads: leads.filter((l) => l.category === 'building'),
    solar_leads: leads.filter((l) => l.category === 'solar'),
    next_url: nextUrl,
  };
}

function renderOparlMarkdown(result) {
  const lines = [
    '# OParl-Ratsvorlagen & Frühindikatoren (kein Kaufangebot)',
    `Endpunkt: ${result.endpoint_url} · Nutzung: ${result.filters.use} · Seiten gelesen: ${result.pages_fetched}`,
    'Wichtiger Hinweis: Ratsvorlagen und Tagesordnungspunkte sind **keine Grundstücksangebote** (`not_an_offer: true`, `price_eur: null`) und werden strikt getrennt von aktiven Kauf-/Budgetbeständen geführt. Bauland- und Solar-Vorlagen bleiben getrennt.',
    '',
    `## Bauland- & Grundstücks-Frühindikatoren (${result.building_leads.length})`,
  ];
  if (!result.building_leads.length) lines.push('- Keine passenden Bauland-Vorlagen gefunden.');
  for (const l of result.building_leads) {
    lines.push(
      `- **${l.title}**${l.date ? ' (' + l.date.slice(0, 10) + ')' : ''} · Signale: ${l.matched_signals.join(', ')} · Quelle: ${l.source_url || 'offen'}`,
    );
  }
  lines.push('', `## Freiflächen-PV / Solar-Frühindikatoren (${result.solar_leads.length})`);
  if (!result.solar_leads.length) lines.push('- Keine passenden Solar-Vorlagen gefunden.');
  for (const l of result.solar_leads) {
    lines.push(
      `- **${l.title}**${l.date ? ' (' + l.date.slice(0, 10) + ')' : ''} · Signale: ${l.matched_signals.join(', ')} · Quelle: ${l.source_url || 'offen'}`,
    );
  }
  return lines.join('\n') + '\n';
}

export async function searchOparlLeads(input) {
  const o = validate(OPARL_SCHEMA, input || {});
  if (o.modified_since) {
    const parsedDate = Date.parse(o.modified_since + 'T00:00:00Z');
    if (
      !Number.isFinite(parsedDate) ||
      new Date(parsedDate).toISOString().slice(0, 10) !== o.modified_since
    ) {
      throw new Error('Ungültiges modified_since-Datum.');
    }
  }
  const start = publicURL(o.endpoint_url);
  const startHost = start.hostname.replace(/^www\./, '').toLowerCase();

  let current = start.href;
  const visited = new Set();
  const allLeads = [];
  const seen = new Set();
  let pagesFetched = 0;
  const fetchNotes = [];

  while (current && pagesFetched < o.max_pages && allLeads.length < o.limit) {
    const targetUrl = publicURL(current);
    if (
      o.modified_since &&
      /\/papers?(?:\/|$)/i.test(targetUrl.pathname) &&
      !targetUrl.searchParams.has('modified_since')
    ) {
      targetUrl.searchParams.set('modified_since', o.modified_since);
    }
    if (visited.has(targetUrl.href)) break;
    visited.add(targetUrl.href);
    if (targetUrl.hostname.replace(/^www\./, '').toLowerCase() !== startHost) {
      fetchNotes.push(
        'Cross-Host-Folgelink in OParl-Antwort nicht automatisch verfolgt: ' + current,
      );
      break;
    }

    const res = await fetchPublic(targetUrl.href, {
      robots_policy: o.robots_policy,
      headers: { Accept: 'application/json, application/ld+json;q=0.9' },
      max_bytes: 3000000,
    });
    pagesFetched++;

    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new Error('OParl-Endpunkt hat kein gültiges JSON geliefert.');
    }

    const parsed = parseOparlPayload(json, targetUrl.href, { use: o.use });
    for (const lead of parsed.leads) {
      const k = `${lead.category}|${lead.id}|${lead.title}`;
      if (seen.has(k)) continue;
      seen.add(k);
      allLeads.push(lead);
    }
    current = parsed.next_url;
  }

  const trimmed = allLeads.slice(0, o.limit);
  const result = {
    status: 'ok',
    lead_type: 'municipal_agenda_lead',
    not_an_offer: true,
    endpoint_url: start.href,
    filters: {
      use: o.use,
      modified_since: o.modified_since || null,
      max_pages: o.max_pages,
      limit: o.limit,
      robots_policy: o.robots_policy,
    },
    pages_fetched: pagesFetched,
    total_leads: trimmed.length,
    building_leads: trimmed.filter((l) => l.category === 'building'),
    solar_leads: trimmed.filter((l) => l.category === 'solar'),
    leads: trimmed,
    notes: [
      'OParl-Einträge sind kommunale Frühindikatoren, keine Verkaufsangebote (not_an_offer: true, price_eur: null).',
      'Bauland- und Freiflächen-PV-/Solar-Vorlagen sind strikt getrennt.',
      ...fetchNotes,
    ],
    sale_confirmed: false,
    investment_ready: false,
    legal_facts_verified: false,
    property_applicability_verified: false,
    market_complete: false,
    format: o.format,
  };
  if (o.format === 'markdown') result.text = renderOparlMarkdown(result);
  return result;
}
