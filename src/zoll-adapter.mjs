import { parseHTML } from 'linkedom';
import { clean, deNumber, germanDate } from './core.mjs';
import { postalLocation } from './geography.mjs';
import { publicURL } from './network.mjs';

export const ZOLL_CATEGORIES = {
  zoll_trailer: 'https://www.zoll-auktion.de/auktion/kategorie/Anh%C3%A4nger/1160',
  zoll_agri: 'https://www.zoll-auktion.de/auktion/kategorie/Agrar_Forst_Baufahrzeuge/1165',
  zoll_trucks: 'https://www.zoll-auktion.de/auktion/kategorie/LKW_Sonder_Einsatz_Nutzfahrzeuge/218',
  zoll_workshop: 'https://www.zoll-auktion.de/auktion/kategorie/Werkstatteinrichtung/1157',
  zoll_tools: 'https://www.zoll-auktion.de/auktion/kategorie/Werkzeug_Zubeh%C3%B6r/1154',
};

function parseZollAmount(raw) {
  const s = clean(raw);
  if (!s || /^[-–—]+$/.test(s)) return null;
  const m = s.match(/(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?/);
  return m ? deNumber(m[0]) : null;
}

function detectVatMode(text) {
  const t = String(text || '');
  if (
    /unterliegt\s+nicht\s+der\s+umsatzsteuer|USt\.?\s*(?:ausgewiesen|enthalten)\s*:\s*Nein|ohne\s+(?:USt|MwSt)\b/i.test(
      t,
    )
  )
    return 'none';
  if (
    /USt\.?\s*(?:ausgewiesen|enthalten)\s*:\s*Ja|inkl\.?\s*(?:gesetzl\.?\s*)?(?:USt|MwSt)|enthält\s+(?:gesetzl\.?\s*)?(?:USt|MwSt)|Umsatzsteuer\s+enthalten|Differenzbesteuer/i.test(
      t,
    )
  )
    return 'included_gross';
  return 'unknown';
}

function productIdFromUrl(u) {
  return u.match(/\/auktion\/produkt\/[^/]+\/(\d+)/i)?.[1] || u.match(/\/(\d+)(?:$|\?)/)?.[1] || u;
}

export function zollCategoryPage(
  html,
  url,
  profile = {
    id: 'zoll_trailer',
    name: 'Zoll-Auktion',
    category: 'public_auction',
    asset_class: 'movable_equipment',
  },
  now = new Date().toISOString(),
) {
  const { document } = parseHTML(String(html || ''));
  let articles = [
    ...document.querySelectorAll(
      '#za-search-result-list ul.auktionen_kachel_list > li > article.row',
    ),
  ];
  if (!articles.length) {
    articles = [...document.querySelectorAll('ul.auktionen_kachel_list > li > article.row')];
  }
  const candidates = [];
  for (const article of articles) {
    const link =
      article.querySelector('.kachel_auktion_link a[href*="/auktion/produkt/"]') ||
      article.querySelector('a[href*="/auktion/produkt/"]');
    if (!link) continue;
    let targetUrl;
    try {
      targetUrl = publicURL(new URL(link.getAttribute('href'), url).href).href;
    } catch {
      continue;
    }
    const title = clean(link.textContent);
    if (!title) continue;
    const metaItems = [...article.querySelectorAll('ul.fa-ul li')].map((li) =>
      clean(li.textContent),
    );
    const locItem = metaItems.find((m) => /\b\d{5}\b/.test(m)) || metaItems[0] || '';
    const geo = postalLocation(locItem);
    const bidItem = metaItems.find((m) => /\b\d+\s*Gebot/i.test(m));
    const bidCount = bidItem ? Number(bidItem.match(/(\d+)/)?.[1]) : null;
    const priceNode = article.querySelector('p.text-right span.font-weight-bold');
    const priceContext = clean(article.querySelector('p.text-right')?.textContent);
    const amount = parseZollAmount(priceNode?.textContent || priceContext);
    const hasBids =
      (bidCount != null && bidCount > 0) || /Aktuelles\s+Gebot|Höchstgebot/i.test(priceContext);
    const currentBid = hasBids ? amount : null;
    const minOffer = !hasBids ? amount : null;
    const id = productIdFromUrl(targetUrl);
    const sourceText = clean([title, ...metaItems, priceContext].filter(Boolean).join(' · '));
    candidates.push({
      id: 'zoll:' + id,
      title,
      location: locItem || 'Ort in der Quelle prüfen',
      state: geo?.state ?? null,
      state_basis: geo ? 'postal_reference' : 'unknown',
      geo,
      source: 'auction',
      asset_class: 'movable_equipment',
      provider: profile?.name || 'Zoll-Auktion',
      source_category: profile?.category || 'public_auction',
      source_type_origin: profile?.curated ? 'curated_catalog' : 'user_declared',
      source_url: targetUrl,
      listing_identity: 'object_url',
      extraction_stage: 'index',
      price_eur: null,
      price_kind: currentBid != null ? 'current_bid' : 'minimum_offer',
      current_bid_eur: currentBid,
      minimum_offer_eur: minOffer,
      bid_count: bidCount,
      vat_mode: 'unknown',
      buyer_premium_pct: 0,
      payment_pickup_days: 10,
      warranty: false,
      documents: [],
      issues: ['Öffentliche Auktion ohne Gewährleistung (warranty: false); Abholfrist 10 Tage'],
      fetched_at: now,
      description: sourceText.slice(0, 700),
      source_text: sourceText.slice(0, 64000),
      source_text_complete: false,
      source_text_basis: 'zoll_category_card',
      provenance: { url, fetched_at: now, extractor: 'zoll_category_list' },
    });
  }
  const next = [];
  const nextLink = document.querySelector(
    'nav[aria-label="Suchergebnis Paginierung"] a[rel="next"]',
  );
  if (nextLink) {
    try {
      const nextUrl = publicURL(new URL(nextLink.getAttribute('href'), url).href);
      const pageNum = Number(
        nextUrl.searchParams.get('pagination') ||
          nextUrl.searchParams.get('page') ||
          nextUrl.pathname.match(/\/(\d+)$/)?.[1] ||
          2,
      );
      if (nextUrl.hostname === new URL(url).hostname && pageNum <= 5) {
        next.push({ url: nextUrl.href, kind: 'page', profile, priority: 12 });
      }
    } catch {
      // Skip malformed pagination URL.
    }
  }
  if (
    !candidates.length &&
    !/keine\s+(?:Auktionen|Ergebnisse|Treffer)|0\s+Treffer/i.test(String(html || ''))
  ) {
    throw new Error('Zoll-Auktion Kategorieseite enthält keine lesbaren Auktionskacheln.');
  }
  return {
    candidates,
    next,
    links: [],
    documents: [],
    parser: 'zoll_category_list',
    scanned_records: articles.length,
    text: null,
  };
}

export function zollDetailPage(
  html,
  url,
  profile = {
    id: 'zoll',
    name: 'Zoll-Auktion',
    category: 'public_auction',
    asset_class: 'movable_equipment',
  },
  now = new Date().toISOString(),
) {
  const { document } = parseHTML(String(html || ''));
  const titleNode = document.querySelector('#ueberschrift_auktion') || document.querySelector('h1');
  const title = clean(titleNode?.textContent);
  if (!title) throw new Error('Zoll-Auktion Detailseite enthält keine lesbare Überschrift.');

  const hochText = clean(document.querySelector('#hoechstgebot')?.textContent);
  const minText = clean(document.querySelector('#minimalgebot')?.textContent);
  const bidsText = clean(document.querySelector('#anz_gebote_zahl')?.textContent);
  const endeText = clean(document.querySelector('#auktions_ende')?.textContent);

  const bidCount = /^\d+$/.test(bidsText) ? Number(bidsText) : null;
  const currentBid = parseZollAmount(hochText);
  const minOffer = parseZollAmount(minText);
  const auctionDate = germanDate(endeText);

  const copy = (
    document.querySelector('main, #content, body') || document.documentElement
  ).cloneNode(true);
  for (const n of copy.querySelectorAll('script,style,svg,nav,header,footer')) n.remove();
  for (const n of copy.querySelectorAll('p,br,li,dt,dd,tr,h1,h2,h3,h4'))
    n.appendChild(copy.ownerDocument.createTextNode(' '));
  const bodyText = clean(copy.textContent);
  const vatMode = detectVatMode(bodyText);
  const locMatch = bodyText.match(/\b(\d{5})\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.\-\s]{1,40})/);
  const location = locMatch ? clean(locMatch[0]) : null;
  const geo = postalLocation(location || bodyText);
  const id = productIdFromUrl(url);

  const candidate = {
    id: 'zoll:' + id,
    title,
    location: location || geo?.postal_code || 'Ort in der Quelle prüfen',
    state: geo?.state ?? null,
    state_basis: geo ? 'postal_reference' : 'unknown',
    geo,
    source: 'auction',
    asset_class: 'movable_equipment',
    provider: profile?.name || 'Zoll-Auktion',
    source_category: profile?.category || 'public_auction',
    source_type_origin: profile?.curated ? 'curated_catalog' : 'user_declared',
    source_url: url,
    listing_identity: 'object_url',
    extraction_stage: 'detail',
    price_eur: null,
    price_kind: currentBid != null ? 'current_bid' : 'minimum_offer',
    current_bid_eur: currentBid,
    minimum_offer_eur: minOffer,
    bid_count: bidCount,
    auction_date: auctionDate,
    auction_label: endeText || null,
    expired: !!auctionDate && auctionDate < new Date(now).toISOString().slice(0, 10),
    vat_mode: vatMode,
    buyer_premium_pct: 0,
    payment_pickup_days: 10,
    warranty: false,
    documents: [],
    issues: [
      'Öffentliche Auktion ohne Gewährleistung (warranty: false); Zahlungs-/Abholfrist 10 Tage',
      ...(vatMode === 'unknown' ? ['USt-Status auf Detailseite prüfen'] : []),
    ],
    fetched_at: now,
    description: bodyText.slice(0, 700),
    source_text: bodyText.slice(0, 64000),
    source_text_complete: bodyText.length <= 64000,
    source_text_basis: 'zoll_detail_fields',
    provenance: { url, fetched_at: now, extractor: 'zoll_detail' },
  };
  return {
    candidates: [candidate],
    next: [],
    links: [],
    documents: [],
    title,
    text: candidate.source_text,
    parser: 'zoll_detail',
  };
}
