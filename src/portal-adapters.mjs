import { parseHTML } from 'linkedom';
import { clean, germanDate } from './core.mjs';
import { landCandidate, landArea, parsePublicPage } from './crawler.mjs';
import { publicURL } from './network.mjs';
import { mediation } from './intermediation.mjs';
import { monetaryObservations, priceEvidence } from './prices.mjs';
const amount = (s) => {
  const m = String(s || '').match(/\d[\d. ]*(?:,\d{1,2})?\s*(?:EUR|€)/i);
  return m
    ? Number(
        m[0]
          .replace(/\s*(?:EUR|€)/i, '')
          .replace(/[. ]/g, '')
          .replace(',', '.'),
      )
    : null;
};
const target = (a, url) => publicURL(new URL(a.getAttribute('href'), url).href).href;
const safeTarget = (a, url) => {
  try {
    return target(a, url);
  } catch {
    return null;
  }
};
const safeDecodeURI = (s) => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};
const profileDefault = (p, name) => p || { id: name, name, category: 'marketplace' };
const list = (candidates, next, parser, extra = {}) => ({
  candidates,
  next,
  links: [],
  documents: [],
  parser,
  ...extra,
});
function kipPriceFields(rawField, fallbackText, area) {
  const labelled = rawField ? 'Kaufpreis: ' + rawField : fallbackText || '';
  const pe = priceEvidence(labelled, area);
  const display =
    pe.price_per_m2 ??
    pe.price_per_ha_eur ??
    pe.price_per_ar_eur ??
    pe.price_eur ??
    pe.minimum_offer_eur ??
    pe.reference_value_eur ??
    null;
  return {
    price_eur: pe.price_eur,
    price_kind: pe.price_kind,
    price_excerpt: pe.price_excerpt,
    price_observations: pe.price_observations,
    ...(pe.minimum_offer_eur != null ? { minimum_offer_eur: pe.minimum_offer_eur } : {}),
    ...(pe.reference_value_eur != null ? { reference_value_eur: pe.reference_value_eur } : {}),
    ...(pe.price_per_m2 != null ? { price_per_m2: pe.price_per_m2 } : {}),
    ...(pe.price_per_ha_eur != null ? { price_per_ha_eur: pe.price_per_ha_eur } : {}),
    ...(pe.price_per_ar_eur != null ? { price_per_ar_eur: pe.price_per_ar_eur } : {}),
    display_price_eur_claim: display,
  };
}
export function portalPage(html, url, profile, now) {
  const u = new URL(url),
    decodedPath = safeDecodeURI(u.pathname),
    { document } = parseHTML(html);
  if (/(?:^|\.)mapio\.net$/.test(u.hostname) && /\/gegend(?:-new)?\//i.test(u.pathname)) {
    const p = profileDefault(profile, 'Mapio'),
      candidates = [],
      seen = new Set();
    for (const a of document.querySelectorAll('a[href*="/expose/"]')) {
      const heading = a.querySelector('p[title],h2,h3');
      if (!heading) continue;
      const href = safeTarget(a, url);
      if (!href || seen.has(href)) continue;
      seen.add(href);
      const title = clean(heading.textContent),
        info = heading.parentElement,
        priceText = clean(heading.nextElementSibling?.textContent),
        parts = [...info.children].map((n) => clean(n.textContent)),
        text = parts.join(' ');
      const claims = monetaryObservations(priceText),
        primary = claims.find((o) => o.unit === 'object' && !o.period),
        area = landArea(parts[2] || priceText),
        location = parts[3] || null;
      const observations = primary
        ? monetaryObservations(text)
            .filter((o) => o.unit === 'object' && o.amount === primary.amount)
            .map((o) => ({ ...o, kind: 'asking_price' }))
        : [];
      const r = landCandidate(text, title, href, p, now, 0, {
        source_text: text,
        object_evidence: true,
        price_eur: primary?.amount ?? null,
        price_kind: 'asking_price',
        price_excerpt: primary?.quote,
        price_observations: observations,
        area_m2: area,
        location,
        extractor: 'mapio_object_card',
      });
      if (!r) continue;
      Object.assign(r, {
        listing_identity: 'object_url',
        extraction_stage: 'index',
        source_text_complete: false,
        display_price_eur_claim: primary?.amount ?? null,
        provenance: { url, fetched_at: now, extractor: 'mapio_object_card' },
      });
      candidates.push(r);
    }
    const parsed = parsePublicPage(html, url, p, now);
    if (
      !candidates.length &&
      !/keine (?:Angebote|Ergebnisse)|0 (?:Angebote|Ergebnisse)/i.test(parsed.text || '')
    )
      throw new Error('Mapio: Ergebnisliste ohne lesbare Objektkarten; Parser prüfen.');
    return list(candidates, [], 'mapio_object_cards', {
      title: clean(document.querySelector('h1,title')?.textContent),
      links: parsed.links,
      scanned_records: candidates.length,
    });
  }

  if (/(?:^|\.)lgsa\.de$/.test(u.hostname) && /\/grundstueckdetailseite\//i.test(u.pathname)) {
    const h = document.querySelector('h1'),
      scope = h?.parentElement;
    if (!h || !scope) return null;
    const copy = scope.cloneNode(true);
    for (const n of copy.querySelectorAll('script,style,nav,footer,header')) n.remove();
    for (const n of copy.querySelectorAll('p,li,h1,h2,h3'))
      n.appendChild(document.createTextNode(' '));
    const text = clean(copy.textContent),
      title = clean(h.textContent),
      location = text.match(/Das Grundstück liegt[^.!?]+[.!?]?/)?.[0] || null;
    const totalLabel = text.match(
      /(?:Grundstücks(?:größe|fläche)|Gesamtfläche)\s*:?[ \t]*\d[\d., ]*\s*(?:m²|m2|qm|ha)/i,
    );
    const p = profileDefault(profile, 'Landgesellschaft Sachsen-Anhalt'),
      r = landCandidate(text, title, url, p, now, 0, {
        source_text: text,
        area_m2: totalLabel ? landArea(totalLabel[0]) : null,
        location,
        object_evidence: true,
        extractor: 'lgsa_object_detail',
      });
    if (!r) return null;
    const parsed = parsePublicPage(html, url, p, now);
    Object.assign(r, {
      listing_identity: 'object_url',
      extraction_stage: 'detail',
      documents: parsed.documents,
      area_status: totalLabel ? 'listing_value' : 'unknown',
      area_m2: totalLabel ? landArea(totalLabel[0]) : null,
    });
    if (!totalLabel && /Flächennutzungsplan|Gartenland.*Ackerland/i.test(text))
      r.issues.push(
        'Genannte Teil- und Planflächen ergeben keine nachgewiesene Gesamtfläche; Exposé und Flurstücke gezielt prüfen.',
      );
    return list([r], [], 'lgsa_object_detail', { title, text, documents: parsed.documents });
  }

  if (u.hostname === 'www.kip.net' && /_G\d+/.test(decodedPath)) {
    const p = profileDefault(profile, 'KIP'),
      h = document.querySelector('h1'),
      boxes = [...document.querySelectorAll('.exposeInfoBox')].filter(
        (b) =>
          !/^Kontaktdaten|Kontakt zum Anbieter|Ihre Anfrage|Anbieter dieses/i.test(
            clean(b.querySelector('h2,h3')?.textContent),
          ),
      );
    if (!h || !boxes.length) throw new Error('KIP: Objektfelder der Detailseite fehlen.');
    const fields = {};
    for (const b of boxes)
      for (const row of b.querySelectorAll('.exposeInfoBoxRow')) {
        const k = clean(row.querySelector('.exposeInfoBoxKey')?.textContent),
          v = clean(row.querySelector('.exposeInfoBoxValue')?.textContent);
        if (k && v) fields[k] = v;
      }
    const first = boxes[0],
      title = clean(h.textContent),
      baseText = clean(title + ' ' + boxes.map((b) => b.textContent).join(' ')),
      text =
        fields.Käuferprovision && !/Käuferprovision\s*:/i.test(baseText)
          ? clean(baseText + ' Käuferprovision: ' + fields.Käuferprovision)
          : baseText,
      area = landArea(fields['Fläche (ca.)'] || fields.Größe || first.textContent),
      priceData = kipPriceFields(fields.Kaufpreis, first.textContent, area),
      location = clean(first.querySelector('h2,h3')?.textContent);
    const r = landCandidate(text + ' Grundstück Kaufangebot', title, url, p, now, 0, {
      source_text: text,
      area_m2: area,
      price_eur: priceData.price_eur,
      price_kind: priceData.price_kind,
      price_excerpt: priceData.price_excerpt,
      price_observations: priceData.price_observations,
      location,
      extractor: 'kip_object_fields',
    });
    if (!r) return null;
    Object.assign(r, priceData, {
      listing_identity: 'object_url',
      extraction_stage: 'detail',
      source_text_complete: false,
      documents: parsePublicPage(html, url, p, now).documents,
      intermediation: mediation(
        fields.Käuferprovision ? text + ' Käuferprovision: ' + fields.Käuferprovision : text,
        url,
      ),
    });
    if (
      /oder|wahlweise/i.test(title) &&
      [...title.matchAll(/\d[\d.,]*\s*(?:m²|qm|€)/g)].length > 2
    ) {
      r.price_eur = null;
      r.price_kind = 'ambiguous';
      r.issues.push('Mehrere Kauf-/Flächenoptionen: konkretes Teilgrundstück und Preis prüfen');
    }
    return list([r], [], 'kip_object_fields');
  }
  if (
    u.hostname === 'www.kip.net' &&
    !/\/bauen\/grundstuecke(?:\/\d+)?\/?$/.test(u.pathname) &&
    !/_G\d+/.test(decodedPath)
  ) {
    const links = [],
      prefix = u.pathname.replace(/\/$/, '');
    for (const a of document.querySelectorAll('a[href]'))
      try {
        const href = target(a, url),
          v = new URL(href),
          label = clean(a.textContent);
        if (
          v.hostname !== u.hostname ||
          a.closest('footer') ||
          /impressum|datenschutz|anbieter|mieten\/|standortinformationen/.test(v.pathname)
        )
          continue;
        const category = /\/bauen\/grundstuecke\/?$/.test(v.pathname);
        const regional =
          v.pathname.startsWith(prefix + '/') &&
          v.pathname.split('/').filter(Boolean).length === 2 &&
          prefix.split('/').filter(Boolean).length === 1;
        if (category || regional)
          links.push({
            url: href,
            title: label,
            same_origin: true,
            kind: category ? 'pagination' : 'regional_directory',
          });
      } catch {
        // Skip entries without a valid public URL; other entries continue.
      }
    if (links.length)
      return {
        ...list([], [], 'kip_region_directory'),
        links: [...new Map(links.map((l) => [l.url, l])).values()],
      };
  }
  if (u.hostname === 'www.kip.net' && /\/bauen\/grundstuecke(?:\/\d+)?\/?$/.test(u.pathname)) {
    const p = profileDefault(profile, 'KIP'),
      candidates = [];
    for (const b of document.querySelectorAll('.list-element')) {
      const a = b.querySelector('h3 a[href*="_G"]');
      if (!a) continue;
      const href = safeTarget(a, url);
      if (!href) continue;
      const title = clean(a.textContent),
        fields = {};
      for (const dl of b.querySelectorAll('dl'))
        fields[clean(dl.querySelector('dd')?.textContent)] = clean(
          dl.querySelector('dt')?.textContent,
        );
      const text = clean(b.textContent),
        area = landArea(fields.Größe || ''),
        priceData = kipPriceFields(fields.Kaufpreis, '', area),
        location = clean(b.querySelector('h4')?.textContent);
      const r = landCandidate('Grundstück Kaufangebot ' + text, title, href, p, now, 0, {
        area_m2: area,
        location,
        price_eur: priceData.price_eur,
        price_kind: priceData.price_kind,
        price_excerpt: priceData.price_excerpt,
        price_observations: priceData.price_observations,
        source_text: text,
        extractor: 'kip_object_card',
      });
      if (!r) continue;
      Object.assign(r, priceData, {
        id: 'kip:' + href.match(/_G(\d+)/)?.[1],
        listing_identity: 'object_url',
        area_m2: area,
        extraction_stage: 'index',
        provenance: { url, fetched_at: now, extractor: 'kip_object_card' },
        source_text_complete: false,
      });
      if (
        /oder|wahlweise/i.test(title) &&
        [...title.matchAll(/\d[\d.,]*\s*(?:m²|qm|€)/g)].length > 2
      ) {
        r.issues.push('Mehrere Kauf-/Flächenoptionen: konkretes Teilgrundstück und Preis prüfen');
        r.price_eur = null;
        r.price_kind = 'ambiguous';
      }
      candidates.push(r);
    }
    const next = [];
    for (const a of document.querySelectorAll('.pagination a[href],a[rel="next"]'))
      try {
        const href = target(a, url);
        if (
          new URL(href).hostname === u.hostname &&
          /\/bauen\/grundstuecke/.test(href) &&
          href !== url
        )
          next.push({ kind: 'page', url: href, profile: p, priority: 12 });
      } catch {
        // Skip entries without a valid public URL; other entries continue.
      }
    if (
      !candidates.length &&
      !/keine|0 Grundstück|keinen Treffer/i.test(
        document.querySelector('main')?.textContent || document.body?.textContent || '',
      )
    )
      throw new Error('KIP: Angebotsliste ohne lesbare Objektkarten; Parser prüfen.');
    return list(candidates, next, 'kip_object_cards', { scanned_records: candidates.length });
  }
  if (u.hostname === 'www.diia.de' && u.searchParams.get('page') === 'objectListRunning') {
    const p = profileDefault(profile, 'DIIA'),
      candidates = [];
    for (const b of document.querySelectorAll('li.object-list-item[id^="object-"]')) {
      const a = b.querySelector('h2 a[href]');
      if (!a) continue;
      const href = safeTarget(a, url);
      if (!href) continue;
      const title = clean(a.textContent),
        text = clean(b.textContent);
      if (!/grundstück|acker|grünland|wald|weinberg|freifläche|wiese/i.test(title)) continue;
      const node = [...b.querySelectorAll('span.currency')].find((n) =>
        /Startpreis/.test(n.parentElement?.parentElement?.textContent || ''),
      );
      const minimum = amount(node?.textContent),
        location = clean(
          [
            b.querySelector('.postal-code')?.textContent,
            b.querySelector('.locality')?.textContent,
          ].join(' '),
        ),
        r = landCandidate(text + ' Grundstück Kaufauktion', title, href, p, now, 0, {
          source_text: text,
          location,
          extractor: 'diia_live_auction_card',
        });
      if (!r) continue;
      Object.assign(r, {
        id: 'diia:' + u.hostname + ':' + new URL(href).searchParams.get('loadObjectId'),
        listing_identity: 'object_url',
        source: 'sale',
        auction_type: 'voluntary',
        price_eur: null,
        valuation_eur: null,
        minimum_offer_eur: minimum,
        price_kind: minimum ? 'minimum_offer' : 'unknown',
        auction_date: germanDate(text.match(/Zuschlag am[^U]+Uhr/)?.[0] || ''),
        source_text_complete: false,
        extraction_stage: 'index',
        intermediation: mediation(text + ' Immobilienmakler', href),
        provenance: { url, fetched_at: now, extractor: 'diia_live_auction_card' },
      });
      r.issues.push(
        'Freiwillige Auktion: Startpreis ist kein erreichbarer Kaufpreis; Aufgeld und Bedingungen offen',
      );
      candidates.push(r);
    }
    if (
      !document.querySelector('li.object-list-item') &&
      !/keine.*(?:Auktion|Objekte)/i.test(document.body?.textContent || '')
    )
      throw new Error('DIIA: laufende Objektliste nicht erkannt.');
    return list(candidates, [], 'diia_live_auction_cards', {
      scanned_records: document.querySelectorAll('li.object-list-item').length,
    });
  }
  if (u.hostname === 'www.bahnliegenschaften.de' && /^\/immobilien\/?$/.test(u.pathname)) {
    const p = profileDefault(profile, 'DB Bahnliegenschaften'),
      candidates = [];
    for (const b of document.querySelectorAll('.c-map__info')) {
      const a = b.querySelector('a[href*="/detailseite/"]'),
        h = b.querySelector('h3');
      if (!a || !h) continue;
      const href = safeTarget(a, url);
      if (!href) continue;
      const title = clean(h.textContent),
        text = clean(b.textContent),
        r = landCandidate(
          (/Kleingartenanlage/i.test(title) ? 'Grundstück ' : '') + text + ' Kaufangebot',
          title,
          href,
          p,
          now,
          0,
          {
            location: clean(b.querySelector('.c-map__text')?.textContent),
            source_text: text,
            extractor: 'db_property_marker',
          },
        );
      if (r) {
        r.listing_identity = 'object_url';
        r.source_text_complete = false;
        r.provenance.url = url;
        r.extraction_stage = 'index';
        candidates.push(r);
      }
    }
    if (!document.querySelector('.c-map__info'))
      throw new Error('Bahnliegenschaften: einzelne Angebotsmarker fehlen.');
    return list(
      [...new Map(candidates.map((c) => [c.source_url, c])).values()],
      [],
      'db_property_markers',
      { scanned_records: document.querySelectorAll('.c-map__info').length },
    );
  }
  // Detail pages use bounded object fields; index cards are kept if extraction fails.
  if (u.hostname === 'www.diia.de' && u.searchParams.get('page') === 'auctionObjectDetail') {
    const main = document.querySelector('main') || document.body,
      h = main.querySelector('h1');
    if (!h) return null;
    const clone = main.cloneNode(true);
    for (const n of clone.querySelectorAll(
      'script,style,nav,footer,[id*="BidAgent"],.object-list-item',
    ))
      n.remove();
    const text = clean(clone.textContent),
      p = profileDefault(profile, 'DIIA'),
      r = landCandidate(text, clean(h.textContent), url, p, now, 0, {
        source_text: text,
        object_evidence: true,
        extractor: 'diia_object_detail',
      });
    if (!r) return null;
    const minimum = amount(
      text.match(/\d[\d., ]*\s*(?:EUR|€)\s*Startpreis/i)?.[0] ||
        text.match(/Startpreis\s*[:-]?\s*\d[\d., ]*\s*(?:EUR|€)/i)?.[0],
    );
    r.source = 'sale';
    r.auction_type = 'voluntary';
    r.price_eur = null;
    r.valuation_eur = null;
    r.minimum_offer_eur = minimum;
    r.price_kind = minimum ? 'minimum_offer' : 'unknown';
    r.listing_identity = 'object_url';
    r.extraction_stage = 'detail';
    r.intermediation = mediation(text + ' Immobilienmakler', url);
    r.documents = parsePublicPage(html, url, p, now).documents;
    r.issues = [
      ...new Set([
        ...(r.issues || []),
        'Freiwillige Auktion: Startpreis ist kein erreichbarer Kaufpreis; Aufgeld und Bedingungen offen',
      ]),
    ];
    return list([r], [], 'diia_object_detail');
  }
  return null;
}
