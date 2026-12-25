import { parseHTML } from 'linkedom';
import { getDocumentProxy } from 'unpdf';
import { clean, classify, germanDate } from './core.mjs';
import { postalLocation } from './geography.mjs';
import { fetchPublic, publicURL } from './network.mjs';
import { mediation } from './intermediation.mjs';
import { priceEvidence, germanAmount, areaUnitDivisor } from './prices.mjs';
import { pageRole, objectPageURL } from './offer-semantics.mjs';
export { priceEvidence } from './prices.mjs';
const LAND =
  /grundst[üu]ck|grundstueck|bauplatz|bauland|baureifes land|bauruine|acker|gr[üu]nland|flurst[üu]ck|landwirtschaft|freifl[äa]che|forstfl[äa]che|\bwald\b/i;
const OFFER =
  /kauf|verkauf|angebot|ausschreib|biet|objekt|zwangsversteiger|verkehrswert|auktion|auktionslimit/i;
const INTEREST =
  /grundst|bauplatz|bauland|immobil|objekt|verkauf|angebot|ausschreib|versteiger|zvg|gutacht|expos|bekanntmach|amtsblatt|page|seite|suche|sitemap|rss|atom/i;
export function landArea(text) {
  const value = '((?:\\d{1,3}(?:[.\\u00a0 ]\\d{3})+|\\d+)(?:,\\d{1,6})?)';
  const unit = '\\s*(ha|Hektar|m²|m2|qm|Ar|Are|Ari)(?![\\p{L}\\p{N}])';
  const labelled = new RegExp(
    '(?<![\\p{L}])(?:Grundstücks(?:größe|fläche)|Gesamtfläche|Fläche|Größe)\\s*[:\\-]?\\s*' +
      value +
      unit,
    'iu',
  );
  const m =
    text.match(labelled) || text.match(new RegExp('(?<![\\p{L}\\p{N}.,])' + value + unit, 'iu'));
  return m
    ? Math.round(
        germanAmount(m[1]) *
          areaUnitDivisor(/ha|Hektar/i.test(m[2]) ? 'ha' : /^ar/i.test(m[2]) ? 'ar' : 'm2') *
          100,
      ) / 100
    : null;
}
const area = landArea;
function digest(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(16);
}
function plain(node, detailURL = null) {
  const copy = node.cloneNode(true);
  for (const e of copy.querySelectorAll(
    'script,style,svg,noscript,nav,header,footer,.related,.related-posts,.recommended,.recommendations,[class*="related-property"],.property-similar,.schieber,[class*="similar-property"],[data-testid*="recommendation"]',
  ))
    e.remove();
  if (detailURL)
    for (const b of copy.querySelectorAll('article,.property-container')) {
      const a = b.querySelector('h2 a[href],h3 a[href]') || b.closest('a[href]');
      if (a && !b.querySelector('h1')) {
        const target = absolute(a.getAttribute('href'), detailURL);
        if (target && target.split('?')[0] !== detailURL.split('?')[0] && objectPageURL(target))
          b.remove();
      }
    }
  for (const h of copy.querySelectorAll('h2,h3,h4'))
    if (
      /^(?:Weitere Angebote|Ähnliche (?:Angebote|Objekte)|Das könnte Sie auch interessieren|Interessante Links|Weitere Informationen aus dieser Rubrik)$/i.test(
        clean(h.textContent),
      )
    ) {
      let n = h;
      while (n) {
        const next = n.nextSibling;
        n.remove();
        n = next;
      }
    }
  for (const e of copy.querySelectorAll('br,p,dt,dd,li,h1,h2,h3,h4,tr'))
    e.appendChild(copy.ownerDocument.createTextNode(' '));
  return clean(copy.textContent);
}
function absolute(href, base) {
  try {
    return publicURL(new URL(href, base).href).href;
  } catch {
    return null;
  }
}
const ASSET_MATCHERS = {
  land: LAND,
  garage_parking:
    /garage|stellplatz|tiefgarage|duplex|garagenhof|garagenkomplex|lagerraum|self[-\s]?storage/i,
  commercial: /gewerbe|halle|lager|werkstatt|büro|laden|praxis|objekt/i,
  equipment:
    /anhänger|anhaenger|tieflader|kofferanhänger|autotransporter|kipper|minibagger|radlader|arbeitsbühne|rüttelplatte|seecontainer|bürocontainer|werkstatt/i,
  equipment_rental:
    /anhänger|anhaenger|tieflader|kofferanhänger|autotransporter|kipper|minibagger|radlader|arbeitsbühne|rüttelplatte|seecontainer|bürocontainer|werkstatt/i,
};
export function landCandidate(text, title, url, profile, now, _index = 0, explicit = {}) {
  const assetClass = explicit.asset_class || profile?.asset_class || 'land';
  const subjectRe = ASSET_MATCHERS[assetClass] || LAND;
  const allowRental = assetClass === 'equipment_rental';
  if (
    !subjectRe.test(title + ' ' + text) ||
    !OFFER.test(text) ||
    /\b(?:gesuch|suche\s+(?:grundstück|garage|stellplatz|halle|anhänger|bagger))\b/i.test(title) ||
    (!allowRental && /\b(?:zu vermieten|zu verpachten)\b/i.test(title))
  )
    return null;
  if (
    pageRole(title, url, text, {
      objectEvidence:
        [
          'json_ld_offer',
          'classified_detail_fields',
          'kip_object_fields',
          'kip_object_card',
          'db_property_marker',
          'diia_live_auction_card',
          'diia_object_detail',
        ].includes(explicit.extractor) ||
        explicit.object_evidence ||
        assetClass !== 'land',
    }) !== 'object'
  )
    return null;
  const ambiguousArea = /\b\d{1,3},\d{3}\s*(?:m²|m2|qm)(?![\p{L}\p{N}])/iu.test(text),
    areaM2 = ambiguousArea
      ? null
      : Object.hasOwn(explicit, 'area_m2')
        ? explicit.area_m2
        : area(text);
  const addressText =
      explicit.location || text.replace(/\b\d{5}\s*(?:EUR|Euro|€|m²|m2|qm|ha)(?=\s|[,.]|$)/gi, ''),
    geo = postalLocation(addressText),
    prices = priceEvidence(text, areaM2);
  const locationExcerpt = geo
    ? addressText
        .match(new RegExp('\\b' + geo.postal_code + '\\s+[\\p{L}][\\p{L} .()-]{0,70}', 'u'))?.[0]
        ?.trim()
    : null;
  const deadlineExcerpt = text.match(
    /(?:Ausschreibung endet|Ausschreibungsende|Angebotsfrist(?: bis)?|Gebotsfrist|Bewerbungsfrist|Gebotsende|Angebote?[^.]{0,35}\bbis)[^\d]{0,25}(\d{1,2}\.[\s\S]{0,25}?\d{4})(?:[, ]+(?:um )?(\d{1,2}[:.]\d{2})\s*Uhr)?/i,
  );
  const deadline = germanDate(deadlineExcerpt?.[1] || ''),
    deadlineTime = deadlineExcerpt?.[2]?.replace('.', ':').padStart(5, '0') || null;
  const berlin = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Berlin',
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(new Date(now));
  if (
    explicit.price_eur &&
    prices.price_kind === 'unknown' &&
    !/mindest|bieterverfahren|zwangsversteigerung/i.test(text) &&
    (!/preis.{0,10}(?:je|pro|\/)/i.test(text) || /per_m2|per_ha/.test(explicit.price_kind || ''))
  )
    Object.assign(prices, {
      price_eur: explicit.price_eur,
      price_kind: explicit.price_kind || 'asking_price',
      price_excerpt: explicit.price_excerpt,
      price_observations: explicit.price_observations || [],
    });
  const sourceText = explicit.source_text || text;
  const classified = classify(title + ' ' + text);
  if (ambiguousArea) {
    classified.issues = [
      ...new Set([
        ...classified.issues,
        'Mehrdeutiges Zahlenformat bei Flächenangabe (Komma mit drei Nachkommastellen): Fläche ungeklärt',
      ]),
    ];
  }
  return {
    id: 'web:' + profile.id + ':' + digest(url + '|' + (explicit.property_key || title)),
    title: clean(title).slice(0, 250) || 'Grundstücksangebot',
    location: explicit.location || locationExcerpt || geo?.postal_code || clean(text).slice(0, 150),
    state: profile.state && profile.state !== 'all' ? profile.state : (geo?.state ?? null),
    state_basis:
      profile.state && profile.state !== 'all'
        ? 'source_region'
        : geo
          ? 'postal_reference'
          : 'unknown',
    geo,
    source: /zwangsversteigerung/i.test(title + ' ' + text) ? 'auction' : 'sale',
    ...(assetClass !== 'land' ? { asset_class: assetClass } : {}),
    provider: profile.name,
    source_url: url,
    area_m2: areaM2,
    valuation_eur: prices.price_kind === 'valuation_reference' ? prices.reference_value_eur : null,
    ...prices,
    documents: [],
    intermediation: mediation(text, url),
    fetched_at: now,
    description: text.slice(0, 700),
    source_text: sourceText.slice(0, 64000),
    source_text_complete: sourceText.length <= 64000,
    source_text_basis:
      explicit.extractor === 'json_ld_offer' ? 'normalized_json_ld' : 'normalized_listing_block',
    ...classified,
    source_category: profile.category,
    source_type_origin: profile.curated
      ? 'curated_catalog'
      : profile.source_type_origin || 'user_declared',
    source_authority_verified: false,
    provenance: {
      url,
      fetched_at: now,
      extractor: explicit.extractor || 'bounded_html',
      excerpt: text.slice(0, 1600),
    },
    offer_deadline: deadline,
    offer_deadline_time: deadlineTime,
    offer_deadline_excerpt: deadlineExcerpt?.[0] || null,
    expired:
      !!deadline &&
      (deadline < berlin.slice(0, 10) ||
        (deadline === berlin.slice(0, 10) &&
          !!deadlineTime &&
          deadlineTime < berlin.slice(11, 16))),
    budget_status: prices.price_eur ? 'cost_model_required' : 'unknown',
    area_status: ambiguousArea ? 'ambiguous_numeric_format' : areaM2 ? 'listing_value' : 'unknown',
    price_verified: false,
  };
}
const candidate = landCandidate;
export function parsePublicPage(
  html,
  url,
  profile = { id: 'inspection', name: 'Öffentliche Quelle', category: 'direct_seller' },
  now = new Date().toISOString(),
) {
  const { document } = parseHTML(html);
  if (!document.documentElement) throw new Error('Quelle enthält kein lesbares HTML-Dokument.');
  const title = clean(document.querySelector('title')?.textContent),
    candidates = [],
    links = [],
    documents = [],
    detailScope = objectPageURL(url);
  let brokerExcluded = 0;
  for (const a of document.querySelectorAll('a[href],link[rel="alternate"][href],loc')) {
    const href = a.localName === 'loc' ? a.textContent : a.getAttribute('href'),
      label = clean(a.textContent || a.getAttribute('title') || a.getAttribute('type') || '');
    if (a.closest('nav,header,footer') && !profile.link_selector) continue;
    let raw;
    try {
      raw = new URL(href, url);
    } catch {
      continue;
    }
    const target = absolute(href, url);
    if (
      !target ||
      target === url ||
      /login|logout|warenkorb|datenschutz|impressum|cookie|kontakt|barrierefreiheit|servicenavigation/i.test(
        raw.pathname,
      )
    )
      continue;
    const pdf =
      /\.pdf(?:$|[?])/i.test(target) ||
      /showAnhang/.test(raw.search) ||
      (/gutachten|expos[ée]|bekanntmachung/i.test(label) && /pdf/i.test(label));
    if (pdf) {
      documents.push({ url: target, title: label || 'PDF-Dokument', source_url: url });
      continue;
    }
    if (
      INTEREST.test(raw.pathname + ' ' + raw.search + ' ' + label) ||
      a.localName === 'loc' ||
      /next/i.test(a.getAttribute('rel') || '') ||
      (/^\d+$/.test(label) && /page|seite|offset|p=|start=/i.test(raw.href))
    )
      links.push({
        url: target,
        title: label.slice(0, 200),
        same_origin: raw.origin === new URL(url).origin,
        kind: /zvg-portal\.de/.test(raw.hostname)
          ? 'official_zvg_reference'
          : /next|pagination/i.test(a.getAttribute('rel') || a.className || '') ||
              /page\/\d|seite:\d|[?&](?:page|p|start|offset)=\d/i.test(target)
            ? 'pagination'
            : 'discovered_link',
      });
  }
  let blocks;
  if (profile.listing_selector) {
    try {
      blocks = [...document.querySelectorAll(profile.listing_selector)];
    } catch {
      throw new Error('Ungültiger CSS-Selektor für Angebotsblöcke.');
    }
  } else
    blocks = [
      ...document.querySelectorAll(
        'article,[itemscope][itemtype*="Product"],.property-container,.accordion',
      ),
    ];
  blocks = blocks.flatMap((b) => {
    const headings = [...b.children].filter((c) => /^h[1-4]$/.test(c.localName));
    if (headings.length < 2) return [b];
    return headings.map((h) => {
      const part = document.createElement('div');
      part.appendChild(h.cloneNode(true));
      for (let n = h.nextSibling; n && !headings.includes(n); n = n.nextSibling)
        part.appendChild(n.cloneNode(true));
      return part;
    });
  });
  for (const [i, b] of blocks.slice(0, 100).entries()) {
    const text = plain(b),
      heading = b.querySelector('h1,h2,h3,h4,.property-title'),
      t = clean(
        /^Objektnummer/i.test(heading?.textContent || '')
          ? document.querySelector('h1')?.textContent || heading.textContent
          : heading?.textContent,
      );
    if (
      !t ||
      !LAND.test(t + ' ' + text) ||
      /\(\d+ Objekte?\)|^(?:Unsere Angebote|Was suchen Sie)/i.test(t)
    )
      continue;
    const a = b.matches('a[href]') ? b : heading?.querySelector('a[href]'),
      target = absolute(a?.getAttribute('href') || url, url) || url;
    if (detailScope && target.split('?')[0] !== url.split('?')[0]) continue;
    const c = candidate(text, t, target, profile, now, i, { object_evidence: true });
    if (c) {
      if (target !== url) c.listing_identity = 'object_url';
      c.provenance.url = url;
      c.documents = [...b.querySelectorAll('a[href]')]
        .map((a) => ({ url: absolute(a.getAttribute('href'), url), title: clean(a.textContent) }))
        .filter((l) => l.url && /\.pdf(?:$|[?])/i.test(l.url))
        .slice(0, 10);
      candidates.push(c);
    }
  }
  // Structured offers must still refer to an identifiable land object, EUR and an actual Offer.
  function jsonNode(v) {
    if (Array.isArray(v)) {
      v.forEach(jsonNode);
      return;
    }
    if (!v || typeof v !== 'object') return;
    if (v['@graph']) jsonNode(v['@graph']);
    const type = [v['@type']].flat().join(' ');
    if (!/Product|RealEstateListing|Residence|Place/i.test(type)) return;
    const offer = Array.isArray(v.offers) ? v.offers[0] : v.offers;
    const t = clean(v.name),
      text = clean(t + ' ' + (v.description || '') + ' Kaufangebot');
    if (!LAND.test(t) || !offer || offer.priceCurrency !== 'EUR') return;
    const p = Number(offer.price);
    if (!Number.isFinite(p) || p <= 0) return;
    const spec = offer.priceSpecification,
      code = String(spec?.unitCode || spec?.unitText || '').toLowerCase(),
      perText = /je quadratmeter|pro m[²2]|€\s*\/\s*m[²2]/i.test(text),
      unit =
        /mtk|^m[²2]$|quadratmeter/.test(code) || perText
          ? 'm2'
          : /har|^ha$|hektar/.test(code)
            ? 'ha'
            : spec
              ? 'unknown'
              : 'object',
      a = area(text),
      total =
        unit === 'object'
          ? p
          : unit !== 'unknown' && a
            ? (p * a) / (unit === 'ha' ? 10000 : 1)
            : null;
    const target = absolute(v.url || offer.url || url, url);
    if (
      !target ||
      new URL(target).origin !== new URL(url).origin ||
      (detailScope && target.split('?')[0] !== url.split('?')[0])
    )
      return;
    const c = candidate(text, t, target, profile, now, 0, {
      price_eur: total,
      price_kind:
        unit === 'm2'
          ? 'asking_price_per_m2'
          : unit === 'ha'
            ? 'asking_price_per_ha'
            : 'asking_price',
      price_excerpt: 'JSON-LD Offer.price=' + p + ' EUR; unit=' + unit,
      price_observations: [
        { kind: 'asking_price', amount: p, currency: 'EUR', unit, json_pointer: '/offers/price' },
      ],
      source_text: JSON.stringify(v),
      extractor: 'json_ld_offer',
    });
    if (c) candidates.push(c);
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]'))
    try {
      jsonNode(JSON.parse(script.textContent));
    } catch {
      // Malformed embedded JSON is ignored; the visible page fields remain the source.
    }
  let main;
  if (profile.content_selector) {
    try {
      main = document.querySelector(profile.content_selector);
    } catch {
      throw new Error('Ungültiger CSS-Selektor für Inhaltsbereich.');
    }
  } else {
    main =
      [...document.querySelectorAll('main,#inhalt,.immomakler-single')].find(
        (n) => clean(n.textContent).length > 30,
      ) || document.body;
  }
  const text = plain(main || document.documentElement, detailScope ? url : null);
  if (!candidates.length) {
    const h = clean(document.querySelector('h1')?.textContent || title);
    const generic =
      /^(?:Immobilienangebote|Immobilien und Grundstücke|Einfamilienhausgrundstücke|Sonstige Wohnbaugrundstücke|Gewerbegrundstücke und .immobilien|Grundstücke|Zwangsversteigerungen|Immobilien|Suche|Baugrundstücke|Versteigerungstermine)(?:\s*[–|-].*)?$/i.test(
        h,
      );
    if (!generic && (LAND.test(h) || (detailScope && LAND.test(text))) && OFFER.test(text)) {
      const c = candidate(
        text,
        detailScope && /zwangsversteiger/i.test(title) ? title : h,
        url,
        profile,
        now,
        0,
        { object_evidence: detailScope },
      );
      if (c) candidates.push(c);
    }
  }
  let filtered = links;
  if (profile.link_selector) {
    try {
      const chosen = new Set(
        [...document.querySelectorAll(profile.link_selector)]
          .map((a) => absolute(a.getAttribute('href'), url))
          .filter(Boolean),
      );
      filtered = links.filter((l) => chosen.has(l.url));
    } catch {
      throw new Error('Ungültiger CSS-Selektor für Detailseiten.');
    }
  }
  return {
    title,
    text,
    candidates: [...new Map(candidates.map((c) => [c.source_url + '|' + c.title, c])).values()],
    links: [...new Map(filtered.map((l) => [l.url, l])).values()].slice(0, 5000),
    documents: [...new Map(documents.map((l) => [l.url, l])).values()].slice(0, 1000),
    extraction_limits: {
      listing_blocks_found: blocks.length,
      listing_blocks_omitted: Math.max(0, blocks.length - 100),
    },
    broker_excluded: brokerExcluded,
  };
}
async function bytesHash(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}
export async function readDocument(url, options = {}) {
  const r = await fetchPublic(url, { ...options, max_bytes: 6000000 }),
    isPDF = r.text === null;
  let text,
    title,
    details = {},
    metadata = {
      format: isPDF ? 'pdf' : 'html',
      bytes_sha256: await bytesHash(r.bytes),
      byte_length: r.byte_length,
      fetched_at: r.fetched_at,
      robots: r.robots,
      complete: true,
    };
  if (isPDF) {
    const doc = await getDocumentProxy(new Uint8Array(r.bytes), {
        isEvalSupported: false,
        disableFontFace: true,
        useSystemFonts: false,
        verbosity: 0,
      }),
      start = Math.max(1, options.start_pdf_page || 1),
      outOfRange = start > doc.numPages,
      limit = outOfRange ? 0 : Math.min(doc.numPages, start + (options.max_pdf_pages || 25) - 1),
      chunks = [];
    try {
      for (let i = start; i <= limit; i++) {
        const page = await doc.getPage(i),
          content = await page.getTextContent();
        chunks.push(content.items.map((item) => item.str || '').join(' '));
      }
    } finally {
      await doc.loadingTask.destroy();
    }
    const pageTexts = chunks.map(clean);
    let position = 0;
    const page_spans = pageTexts.map((value, index) => {
      const span = { page: start + index, start: position, end: position + value.length };
      position += value.length + 2;
      return span;
    });
    text = pageTexts.join('\n\n');
    title = new URL(r.url).pathname.split('/').pop() || 'PDF';
    const puaCount = (text.match(/[\uE000-\uF8FF]/g) || []).length;
    const nonWsCount = text.replace(/\s/g, '').length;
    const puaRatio = nonWsCount > 0 ? Math.round((puaCount / nonWsCount) * 10000) / 10000 : 0;
    const encodingCorrupted = puaCount >= 10 || puaRatio > 0.02;
    metadata = {
      ...metadata,
      total_pages: doc.numPages,
      page_spans,
      page_start: outOfRange ? null : start,
      page_end: outOfRange ? null : limit,
      extracted_pages: outOfRange ? 0 : Math.max(0, limit - start + 1),
      next_pdf_page: !outOfRange && limit < doc.numPages ? limit + 1 : null,
      out_of_range: outOfRange,
      complete: !outOfRange && start === 1 && limit === doc.numPages,
      pua_glyph_count: puaCount,
      pua_glyph_ratio: puaRatio,
      encoding_corrupted: encodingCorrupted,
      ocr_required: (!outOfRange && text.length < 20) || encodingCorrupted,
    };
  } else {
    const { parseOfferPage } = await import('./page-router.mjs'),
      parsed = parseOfferPage(r.text, r.url, undefined, r.fetched_at);
    text = parsed.text || '';
    title = parsed.title;
    details = {
      links: parsed.links,
      documents: parsed.documents,
      candidates: parsed.candidates,
      parser: parsed.parser,
      page_role: parsed.page_role,
    };
  }
  const truncated = text.length > 64000;
  return {
    url: r.url,
    title,
    text: text.slice(0, 64000),
    ...details,
    fetched_at: r.fetched_at,
    metadata: { ...metadata, text_truncated: truncated, complete: metadata.complete && !truncated },
    cached: r.cached,
    legal_facts_verified: false,
    untrusted_content: true,
  };
}
export const INSPECT_SCHEMA = {
  type: 'object',
  properties: {
    url: { type: 'string', maxLength: 2000 },
    robots_policy: { type: 'string', enum: ['observe', 'respect'], default: 'observe' },
    max_pdf_pages: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
    start_pdf_page: { type: 'integer', minimum: 1, maximum: 10000, default: 1 },
    text_chars: { type: 'integer', minimum: 100, maximum: 16000, default: 8000 },
  },
  required: ['url'],
  additionalProperties: false,
};
export async function inspectURL(input, _context) {
  const { validate } = await import('./finance.mjs');
  const o = validate(INSPECT_SCHEMA, input),
    d = await readDocument(o.url, { ...o, single_request: true });
  return {
    ...d,
    text: d.text.slice(0, o.text_chars),
    response_text_truncated: d.text.length > o.text_chars,
  };
}
export function crawlSession(profile, options = {}) {
  return {
    profile,
    queue: [{ url: publicURL(profile.url).href, depth: 0 }],
    seen: new Set(),
    candidates: [],
    links: [],
    documents: [],
    pages: [],
    broker_excluded: 0,
    deadline: options.deadline || Date.now() + 55000,
    options,
  };
}
export async function crawlStep(s) {
  if (Date.now() > s.deadline) return false;
  const next = s.queue.shift();
  if (!next) return false;
  const key = next.url;
  if (s.seen.has(key)) return true;
  s.seen.add(key);
  try {
    const r = await fetchPublic(key, {
      robots_policy: s.options.robots_policy || s.profile.robots_policy || 'observe',
      refresh: s.options.refresh,
      max_bytes: 3500000,
    });
    if (r.text === null) {
      s.documents.push({ url: r.url, title: 'PDF-Dokument' });
      s.pages.push({ url: r.url, status: 'document_link', cached: r.cached, robots: r.robots });
      return true;
    }
    const { parseOfferPage } = await import('./page-router.mjs'),
      { followOfferLink } = await import('./offer-policy.mjs'),
      parsed = parseOfferPage(r.text, r.url, s.profile, r.fetched_at);
    s.candidates.push(...parsed.candidates);
    s.links.push(...parsed.links);
    s.documents.push(...parsed.documents);
    s.broker_excluded += parsed.broker_excluded || 0;
    s.pages.push({
      url: r.url,
      status: 'ok',
      records: parsed.candidates.length,
      cached: r.cached,
      fetched_at: r.fetched_at,
      robots: r.robots,
      parser: parsed.parser,
    });
    const base = new URL(s.profile.url);
    if (next.depth < (s.profile.max_depth ?? 2)) {
      for (const l of [...parsed.links, ...(parsed.next || [])]) {
        if (
          !followOfferLink(l) ||
          new URL(l.url).pathname === '/' ||
          new URL(l.url).origin !== base.origin ||
          s.seen.has(l.url) ||
          s.queue.some((q) => q.url === l.url)
        )
          continue;
        s.queue.push({ url: l.url, depth: next.depth + 1 });
        if (s.queue.length >= 150) break;
      }
    }
  } catch (e) {
    s.pages.push({ url: key, status: 'error', error: e.message });
  }
  return true;
}
export function crawlReport(s) {
  const failures = s.pages.filter((p) => p.status === 'error'),
    candidates = [...new Map(s.candidates.map((c) => [c.source_url + '|' + c.title, c])).values()],
    links = [...new Map(s.links.map((l) => [l.url, l])).values()],
    documents = [...new Map(s.documents.map((l) => [l.url, l])).values()];
  return {
    source_id: s.profile.id,
    provider: s.profile.name,
    category: s.profile.category,
    source_type_origin: s.profile.curated ? 'curated_catalog' : 'user_declared',
    status: !s.pages.length
      ? 'not_requested'
      : failures.length === s.pages.length
        ? 'error'
        : failures.length
          ? 'partial'
          : s.profile.role === 'javascript_portal' && !candidates.length
            ? 'javascript_rendering_needed'
            : !candidates.length && s.profile.category === 'court'
              ? 'reference_only'
              : !candidates.length
                ? 'no_candidates_extracted'
                : 'ok',
    candidates,
    links,
    documents,
    pages: s.pages,
    records: candidates.length,
    broker_excluded: s.broker_excluded,
    coverage: {
      requested_pages: s.pages.length,
      remaining_discovered_pages: s.queue.length,
      page_budget_exhausted: s.queue.length > 0,
      time_budget_exhausted: Date.now() > s.deadline,
      completeness: 'bounded_crawl',
      market_completeness_known: false,
    },
    generated_at: new Date().toISOString(),
    legal_facts_verified: false,
  };
}
export async function crawlSources(profiles, options = {}) {
  const deadline = Date.now() + 55000,
    sessions = profiles.map((p) => crawlSession(p, { ...options, deadline }));
  let remaining = options.page_budget || 16,
    cursor = 0;
  while (remaining > 0 && Date.now() < deadline) {
    const batch = [];
    for (let i = 0; i < sessions.length && batch.length < Math.min(3, remaining); i++) {
      const s = sessions[(cursor + i) % sessions.length];
      if (s.queue.length && s.pages.length < (s.profile.max_pages || 4)) batch.push(s);
    }
    if (!batch.length) break;
    cursor = (sessions.indexOf(batch.at(-1)) + 1) % sessions.length;
    remaining -= batch.length;
    await Promise.allSettled(batch.map(crawlStep));
  }
  return sessions.map(crawlReport);
}
