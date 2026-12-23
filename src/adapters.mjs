import {
  unitPriceIndicated,
  areaEvidence,
  priceEvidence,
  monetaryObservations,
  areaUnitDivisor,
  explicitTotalPrice,
  sumParcelAreas,
} from './prices.mjs';
import { parseHTML } from 'linkedom';
import { clean, classify, parseSales, STATES, isWantedOrRental, germanDate } from './core.mjs';
import { landCandidate, landArea, parsePublicPage } from './crawler.mjs';
import { postalLocation } from './geography.mjs';
import { mediation } from './intermediation.mjs';
import { publicURL } from './network.mjs';
export { sumParcelAreas } from './prices.mjs';
export const BIMA_API =
  'https://apis.bundesimmobilien.de/immo/real_estate_offers/search?q=*&page_size=100&offset=0';
const land =
  /grundst|bauland|bauplatz|acker|grünland|forst|wald|freifl|land_plot|landplot|land_property|commercial_land/i;
function inferAssetClassFromUrl(url) {
  const path = String(url || '');
  if (/\/s-garage-lagerraum\//i.test(path)) return 'garage_parking';
  if (/\/s-gewerbeimmobilien\//i.test(path)) return 'commercial';
  if (
    /\/s-nutzfahrzeuge-anhaenger\/|\/s-anhaenger\/|\/s-baumaschinen\/|\/s-seecontainer\//i.test(
      path,
    )
  )
    return 'equipment';
  return 'land';
}
export function bimaPage(json, url, profile, now) {
  if (!Array.isArray(json.data) || !Number.isFinite(json.meta?.total))
    throw new Error('BImA-Schnittstelle: Liste/Gesamtzahl fehlen.');
  const candidates = [];
  for (const item of json.data) {
    const a = item.attributes || {},
      title = clean(a.title || a.offer_id),
      text = clean(
        [title, a.property_type, a.description_note, a.location_note, a.other_note]
          .filter(Boolean)
          .join(' '),
      );
    if (
      (a.property_type
        ? !['buy_site', 'business_site'].includes(a.property_type)
        : !land.test(text)) ||
      /RENT|LEASE/.test(a.commercialization_type || '')
    )
      continue;
    const source_url = 'https://apis.bundesimmobilien.de/immo/real_estate_offers/' + item.id,
      source_text = JSON.stringify(a),
      isPrice =
        /purchase|buy|sale|selling|price|minimum|bid|start|limit|auction/i.test(
          a.display_price_attribute_name || '',
        ) && !/rent/i.test(a.display_price_attribute_name || '');
    const rawPrice = typeof a.display_price === 'number' ? a.display_price : null,
      validPrice = isPrice && !a.price_on_application && rawPrice >= 100 ? rawPrice : null;
    const combinedText = title + ' ' + text;
    const nonFixed =
      /Kaufpreisvorstellung|wirtschaftlichsten Angebot|Bieterverfahren|Auktion(?:slimit)?|Startpreis|Mindestgebot|Versteigerung|diia\.de|dga-ag\.de/i.test(
        combinedText,
      );
    const minOffer =
      /Auktion(?:slimit)?|Startpreis|Mindestgebot|Versteigerung|diia\.de|dga-ag\.de/i.test(
        combinedText,
      );
    const area =
      /plot|land|grund|total_area/i.test(a.display_area_attribute_name || '') &&
      typeof a.display_area === 'number'
        ? a.display_area
        : null;
    const state =
      Object.keys(STATES).find(
        (k) =>
          STATES[k]
            .toLowerCase()
            .replaceAll('ü', 'ue')
            .replaceAll('ä', 'ae')
            .replaceAll('ö', 'oe') === String(a.federal_state).replaceAll('_', '-').toLowerCase(),
      ) || null;
    const related = [
        ...(item.relationships?.downloads?.data || []),
        ...(item.relationships?.expose?.data ? [item.relationships.expose.data] : []),
      ]
        .map(
          (d) => (json.included || []).find((v) => v.id === d.id && v.type === d.type)?.attributes,
        )
        .filter(Boolean),
      documents = [];
    for (const d of related) {
      try {
        const u = publicURL(d.url || d.download_url || d.file_url);
        documents.push({ url: u.href, title: d.title || d.name || 'BImA-Dokument' });
      } catch {
        // Skip document links without a valid public URL.
      }
    }
    const classified = classify(text);
    if (nonFixed) {
      classified.issues = [
        ...new Set([
          ...classified.issues,
          minOffer
            ? 'Kein Festpreis: Auktions-/Mindestgebot oder Versteigerungshinweis (Zuschlag/Endpreis offen)'
            : 'Kein Festpreis: Kaufpreisvorstellung / Bieterverfahren',
        ]),
      ];
    }
    const priceKind =
      validPrice && nonFixed
        ? minOffer
          ? 'minimum_offer'
          : 'guide_value'
        : validPrice
          ? 'asking_price'
          : 'unknown';
    candidates.push({
      id: 'bima:' + item.id,
      title,
      source: 'sale',
      provider: 'BImA Immobilienportal',
      source_category: 'public_seller',
      source_type_origin: 'curated_catalog',
      source_url,
      listing_identity: 'object_url',
      property_key: a.offer_id,
      duplicate_family_key: a.offer_id ? String(a.offer_id).replace(/\.GG\d*$/i, '') : null,
      location: clean((a.postcode || '') + ' ' + (a.city || '')),
      state,
      price_eur: validPrice && nonFixed ? null : validPrice,
      minimum_offer_eur: validPrice && nonFixed && minOffer ? validPrice : null,
      reference_value_eur: validPrice && nonFixed && !minOffer ? validPrice : null,
      price_kind: priceKind,
      price_verified: false,
      price_observations: validPrice
        ? [
            {
              kind: priceKind,
              amount: validPrice,
              currency: 'EUR',
              unit: 'object',
              json_pointer: '/attributes/' + a.display_price_attribute_name,
            },
          ]
        : [],
      area_m2: area,
      valuation_eur: null,
      ...classified,
      documents,
      intermediation: mediation(
        text +
          ' ' +
          (a.has_courtage
            ? 'Maklerprovision ' + (a.courtage || '') + ' ' + (a.courtage_note || '')
            : ''),
        source_url,
      ),
      fetched_at: now,
      description: text.slice(0, 700),
      source_text,
      source_text_complete: true,
      source_text_basis: 'public_bima_json_attributes',
      price_on_application_claim: !!a.price_on_application,
      display_price_claim: rawPrice,
      extraction_stage: 'detail',
      provenance: {
        url,
        fetched_at: now,
        extractor: 'public_bima_json',
        json_pointer: '/data/' + json.data.indexOf(item),
      },
      expired:
        !!a.deleted_at || (!!a.published_until && Date.parse(a.published_until) < Date.parse(now)),
      bima_commercialization: a.commercialization_type,
      coordinates_claim:
        a.latitude && a.longitude
          ? { latitude: a.latitude, longitude: a.longitude, verified: false }
          : null,
    });
  }
  const offset = Number(json.meta.offset) || Number(new URL(url).searchParams.get('offset')) || 0,
    nextOffset = offset + json.data.length,
    next = [];
  if (nextOffset < json.meta.total) {
    if (!json.data.length)
      throw new Error('BImA meldet weitere Angebote, liefert aber eine leere Seite.');
    const u = new URL(url);
    u.searchParams.set('offset', String(nextOffset));
    next.push({ url: u.href, kind: 'bima', profile, priority: 12 });
  }
  return {
    candidates,
    next,
    links: [],
    documents: [],
    total_available_records: json.meta.total,
    scanned_records: json.data.length,
    non_land_or_rental_records: json.data.length - candidates.length,
    parser: 'public_bima_json',
    text: null,
  };
}
export function auctionDetail(html, old, url, now) {
  const normalizedHtml = String(html || '').replace(/&#128;|&#x0*80;|\u0080/gi, '€');
  const { document } = parseHTML(normalizedHtml),
    fields = {};
  const cellText = (cell) => {
    const copy = cell.cloneNode(true);
    for (const n of copy.querySelectorAll('p,br,div,li'))
      n.appendChild(copy.ownerDocument.createTextNode(' '));
    return clean(copy.textContent);
  };
  for (const tr of document.querySelectorAll('tr')) {
    const cells = tr.querySelectorAll('td');
    if (cells.length === 2) {
      const k = cellText(cells[0]),
        v = cellText(cells[1]);
      if (
        k.length < 70 &&
        v &&
        /Beschreibung|Objekt|Lage|Grund|Akten|Termin|Verkehrswert|Amtsgericht|Abteilung/i.test(k)
      )
        fields[k] = v;
    }
  }
  if (!Object.keys(fields).length || /ERROR: Ungültiger|ungültige Anfrage/i.test(normalizedHtml))
    throw new Error('ZVG-Detailseite enthält keine lesbaren Objektfelder.');
  const fieldVal = (prefix) =>
    Object.entries(fields).find(([k]) => new RegExp('^' + prefix + '\\s*:*$', 'i').test(k))?.[1] ||
    '';
  const parsed = parsePublicPage(
      normalizedHtml,
      url,
      { id: 'zvg', name: 'ZVG-Portal · Justiz', category: 'court' },
      now,
    ),
    text = clean(
      Object.entries(fields)
        .map(([k, v]) => k + ': ' + v)
        .join(' '),
    ),
    beschreibung = fieldVal('Beschreibung'),
    grundbuch = fieldVal('Grundbuch'),
    objektLage = fieldVal('Objekt\\/Lage'),
    termin = fieldVal('Termin'),
    aktenzeichen = fieldVal('Aktenzeichen'),
    areaText = [beschreibung, grundbuch, objektLage].filter(Boolean).join(' '),
    parcelAreas = sumParcelAreas(areaText),
    area = parcelAreas.area_m2 ?? landArea(areaText),
    valueEntry = Object.entries(fields).find(([k]) => /^Verkehrswert/i.test(k)),
    valueKey = valueEntry?.[0] || '',
    valueText = valueEntry?.[1] || '',
    hasCurrency = /(?:€|EUR|Euro)/i.test(valueText),
    currencyInKey = /^Verkehrswert\s+in\s*(?:€|EUR)/i.test(valueKey),
    value = valueText
      ? priceEvidence(
          'Verkehrswert: ' + valueText + (!hasCurrency && currencyInKey ? ' EUR' : ''),
          area,
        ).reference_value_eur
      : null,
    title = objektLage ? objektLage.split(':')[0] : old.title;
  const auctionDate = germanDate(termin) || old.auction_date || null;
  const geo = postalLocation(objektLage) || old.geo || null;
  return {
    ...old,
    title,
    location: objektLage ? clean(objektLage.replace(title + ':', '')) : old.location || null,
    geo,
    state: old.state && old.state !== 'unknown' ? old.state : (geo?.state ?? old.state ?? null),
    case_number: aktenzeichen || old.case_number || null,
    ...classify(title + ' ' + text),
    valuation_eur: value ?? old.valuation_eur ?? null,
    valuation_raw: valueText || old.valuation_raw || null,
    auction_date: auctionDate,
    auction_label: termin || old.auction_label || null,
    canceled: /aufgehoben|eingestellt|abgesetzt/i.test(termin) || !!old.canceled,
    expired: !!auctionDate && auctionDate < new Date(now).toISOString().slice(0, 10),
    area_m2: area || old.area_m2,
    ...(parcelAreas.area_observations.length
      ? { area_observations: parcelAreas.area_observations }
      : {}),
    documents: [
      ...new Map([...(old.documents || []), ...parsed.documents].map((d) => [d.url, d])).values(),
    ],
    source_text: text,
    source_text_complete: text.length <= 64000,
    description: areaText.slice(0, 700),
    fetched_at: now,
    extraction_stage: 'detail',
    provenance: { url, fetched_at: now, extractor: 'official_zvg_detail_fields' },
    intermediation: mediation(text, url),
    parcel_mentions: [
      ...text.matchAll(/Flurstück(?:e|snummer)?\s*[:-]?\s*(\d+(?:\s*\/\s*\d+)?)/gi),
    ].map((m) => m[1]),
    auction_terms_verified: false,
  };
}
export function salesPage(html, url, profile, now) {
  const assetClass = profile?.asset_class || inferAssetClassFromUrl(url);
  const nextProfile = profile ? { ...profile, asset_class: assetClass } : profile;
  const candidates = parseSales(html, new Date(now), { asset_class: assetClass }).map((r) => ({
    ...r,
    listing_identity: 'object_url',
    extraction_stage: 'index',
  }));
  const { document } = parseHTML(html),
    next = [];
  for (const a of document.querySelectorAll('a[href]'))
    if (
      /next/i.test(a.getAttribute('rel') || '') ||
      (/Nächste|Weiter|^\d+$/.test(clean(a.textContent)) &&
        /seite:\d+/.test(a.getAttribute('href') || ''))
    )
      try {
        const u = publicURL(new URL(a.getAttribute('href'), url).href),
          targetPath = u.pathname + u.search,
          pageNum = Number(u.pathname.match(/\/seite:(\d+)(?:\/|$)/i)?.[1] || 0);
        if (
          u.hostname === 'www.kleinanzeigen.de' &&
          pageNum <= 5 &&
          !/\/(?:s-)?(?:anzeige:(?:angebote|gesuche)|direktkaufen:aktiv|paketdienst:)|\/(?:preis|anbieter|sortierung):|\+options:|grundstuecke_garten\.(?:art_s|type_s|provision_s)|(?:^|\/)topAds(?:\/|$)|[?&]view=karte\b|\.json(?:$|\?)/i.test(
            targetPath,
          )
        )
          next.push({ url: u.href, kind: 'classifieds', profile: nextProfile, priority: 12 });
      } catch {
        // Skip entries without a valid public URL; other entries continue.
      }
  if (
    !candidates.length &&
    !/keine (?:Anzeigen|Ergebnisse)|0 Ergebnisse|Noch keine Anzeigen/i.test(html)
  )
    throw new Error('Kleinanzeigen-Seite nicht als lesbare Angebotsliste erkannt.');
  return {
    candidates,
    next,
    links: [],
    documents: [],
    parser: 'classified_cards',
    total_available_records:
      Number(
        clean(document.querySelector('h1')?.textContent)
          .match(/von\s+([\d.]+)/)?.[1]
          ?.replaceAll('.', ''),
      ) || null,
    scanned_records: document.querySelectorAll('article[data-adid]').length,
    text: null,
  };
}
export function classifiedDetail(html, url, profile, now) {
  const assetClass = profile?.asset_class || inferAssetClassFromUrl(url);
  const { document } = parseHTML(html),
    h = document.querySelector('#viewad-title,h1'),
    title = clean(h?.textContent);
  const section = document.querySelector('#viewad-description-text,#viewad-description'),
    info = document.querySelector('#viewad-main-info'),
    priceNode = document.querySelector('#viewad-price,.ad-price'),
    address = document.querySelector('#viewad-locality'),
    detailsText = clean(document.querySelector('#viewad-details')?.textContent);
  if (
    !h ||
    !section ||
    /^(?:suche|gesucht|gesuch|wir suchen|ich suche)\b|\bgesucht\b/i.test(title) ||
    /(?:Art|Angebotsart)\s*:?\s*(?:Gesuch|Tausch)\b/i.test(detailsText)
  )
    return null;
  const sellerText = clean(
    [
      ...document.querySelectorAll(
        '#viewad-contact,#viewad-imprint,#viewad-user-info,.userprofile-vip',
      ),
    ]
      .map((n) => n.textContent)
      .join(' '),
  );
  const text = clean(
    [title, info?.textContent, section.textContent, detailsText, sellerText]
      .filter(Boolean)
      .join(' '),
  );
  const priceText = clean(priceNode?.textContent),
    amount =
      Number(
        priceText
          .match(/[\d.]+(?:,\d{1,2})?/)?.[0]
          ?.replaceAll('.', '')
          .replace(',', '.'),
      ) || null;
  const explicitTotal = amount != null && explicitTotalPrice(text, amount),
    pricedUnit = explicitTotal
      ? 'object'
      : monetaryObservations(priceText + ' ' + text).find(
          (o) => o.unit !== 'object' && o.amount === amount,
        )?.unit || (unitPriceIndicated(priceText, amount, text) ? 'm2' : 'object'),
    unit = pricedUnit !== 'object';
  const rawStructuredArea = landArea(detailsText),
    ambiguousDetailsArea = /\b\d{1,3},\d{3}\s*(?:m²|m2|qm)(?![\p{L}\p{N}])/iu.test(detailsText),
    structuredArea = ambiguousDetailsArea ? null : rawStructuredArea,
    areaFacts = areaEvidence(text, structuredArea),
    area = areaFacts.area_m2;
  const ambiguous =
    /Neubaugebiet|(?:neues?|freie)\s+(?:Baugebiet|Bauplätze)|freie Bauplätze/i.test(title) && !unit;
  const placeholder =
    amount !== null &&
    amount < 100 &&
    /VB|verhandel|Symbol|Platzhalter/i.test(priceText + ' ' + text);
  const total =
    ambiguous || placeholder
      ? null
      : unit
        ? area && amount
          ? (amount * area) / areaUnitDivisor(pricedUnit)
          : null
        : amount;
  const rental =
    isWantedOrRental(title) ||
    /(?:Art|Angebotsart)\s*:?\s*(?:Mieten|Miete|Pacht)\b/i.test(detailsText);
  const priceObservation = monetaryObservations(text).find(
    (o) => o.amount === amount && o.unit === pricedUnit,
  );
  const r = landCandidate(
    text + ' Kaufangebot',
    rental && assetClass === 'land' ? 'Grundstück Angebot' : title,
    url,
    profile,
    now,
    0,
    {
      asset_class: assetClass,
      source_text: text,
      price_eur: total,
      price_kind:
        placeholder || amount === null
          ? 'unknown'
          : unit
            ? 'asking_price_per_' + pricedUnit
            : 'asking_price',
      price_observations: priceObservation ? [{ ...priceObservation, kind: 'asking_price' }] : [],
      price_excerpt: priceText,
      area_m2: area,
      location: clean(address?.textContent) || null,
      extractor: 'classified_detail_fields',
    },
  );
  if (!r) return null;
  r.title = title;
  Object.assign(r, areaFacts);
  if (areaFacts.area_status === 'ambiguous_numeric_format' || ambiguousDetailsArea) {
    r.area_m2 = null;
    r.area_status = 'ambiguous_numeric_format';
    r.issues = [
      ...new Set([
        ...(r.issues || []),
        'Mehrdeutiges Zahlenformat bei Flächenangabe (Komma mit drei Nachkommastellen): Fläche ungeklärt',
      ]),
    ];
    if (unit) {
      r.price_eur = null;
      r.price_unit_ambiguous = true;
    }
  }
  if (rental) {
    r.price_eur = null;
    r.price_kind = 'not_for_sale';
    r.transaction_type = 'rental';
  }
  r.listing_identity = 'object_url';
  r.extraction_stage = 'detail';
  r.price_unit_ambiguous = r.price_unit_ambiguous || ambiguous || areaFacts.area_conflict;
  r.display_price_eur_claim = amount;
  if (unit && areaFacts.area_min_m2)
    r.minimum_total_price_claim_eur =
      (amount * areaFacts.area_min_m2) / areaUnitDivisor(pricedUnit);
  if (areaFacts.area_conflict)
    r.issues.push(
      'Flächenwiderspruch: Portalfläche unterschreitet textliche Mindestfläche; Gesamtkaufpreis offen',
    );
  if (ambiguous) {
    r.price_eur = null;
    r.price_kind = 'unknown';
    r.issues.push('Preis-/Flächeneinheit eines Baugebietsangebots ungeklärt');
  }
  const seller = sellerText;
  r.seller_role_claim = /Privater (?:Anbieter|Nutzer)|Privatperson/i.test(seller)
    ? 'private'
    : /Gewerblicher (?:Anbieter|Nutzer)|Immobilienmakler/i.test(seller)
      ? 'commercial'
      : null;
  r.intermediation = mediation(text, url, r.seller_role_claim);
  return r;
}
export function offerBlocks(parsed, html, url, profile, now) {
  const { document } = parseHTML(html);
  const extra = [];
  // These profiles have identifiable per-object cards; an enclosing category list is never a single object.
  for (const block of document.querySelectorAll(
    'a.grundstueckTeaser,.property-item,.immobilie-teaser,.real-estate-item,.objekt-teaser',
  )) {
    const h = block.querySelector('h2,h3,h4'),
      a = block.matches('a[href]') ? block : block.querySelector('a[href]');
    if (!h || !a) continue;
    try {
      const target = publicURL(new URL(a.getAttribute('href'), url).href),
        text = clean(block.textContent);
      const r = landCandidate(text, clean(h.textContent), target.href, profile, now);
      if (r) {
        r.listing_identity = 'object_url';
        r.extraction_stage = 'index';
        r.provenance.url = url;
        extra.push(r);
      }
    } catch {
      // A malformed embedded offer block is skipped; the remaining blocks are still read.
    }
  }
  return { ...parsed, candidates: [...parsed.candidates, ...extra] };
}
