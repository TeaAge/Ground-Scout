import { parseHTML } from 'linkedom';
import { clean, deNumber, germanDate } from './core.mjs';
import { postalLocation } from './geography.mjs';
import { publicURL } from './network.mjs';

export const VEBEG_GROUPS = {
  1070: 'Anhänger',
  1080: 'Baumaschinen',
  1290: 'Transport, Lager, Container',
  1130: 'Werkstattmaschinen',
  1747: 'Arbeitsbühnen',
  1799: 'Kleintransporter',
  1040: 'LKW',
  1150: 'Stromversorgung',
};

// The page shows 20 lots; `all` asks for the complete list.
export function vebegGroupURL(code, { all = false } = {}) {
  return `https://www.vebeg.de/de/verkauf/suchen.htm?DO_SUCHE=1&SUCH_MATGRUPPE=${encodeURIComponent(String(code))}${all ? '&SUCH_STARTREC=0&SUCH_NOPAGINATION=1' : ''}`;
}

export function vebegListPage(
  html,
  url,
  profile = {
    id: 'vebeg_1070',
    name: 'VEBEG',
    category: 'public_auction',
    asset_class: 'movable_equipment',
  },
  now = new Date().toISOString(),
) {
  const { document } = parseHTML(String(html || ''));
  const rawNodes = [...document.querySelectorAll('.los_listrow')];
  const rowContainers = [];
  const seenContainers = new Set();
  for (const el of rawNodes) {
    const container = el.localName === 'td' ? el.closest('tr') || el : el;
    if (!seenContainers.has(container)) {
      seenContainers.add(container);
      rowContainers.push(container);
    }
  }

  const candidates = [];
  for (const row of rowContainers) {
    const link =
      row.querySelector('a.los-detaillink[href*="SHOW_AUS="]') ||
      row.querySelector('a[href*="SHOW_AUS="]');
    if (!link) continue;
    let targetUrl;
    try {
      targetUrl = publicURL(
        new URL(link.getAttribute('href').replace(/&amp;/g, '&'), url).href,
      ).href;
    } catch {
      continue;
    }
    const title = clean(link.textContent);
    if (!title) continue;
    const ausnr = clean(row.querySelector('.losrow_ausnr')?.textContent);
    const gebotstermin = clean(row.querySelector('.losrow_gebotstermin')?.textContent);
    const auctionDate = germanDate(gebotstermin);
    const locCell = row.querySelector('.los_listrow_right');
    const rawLocation = clean(locCell?.textContent?.replace(/STANDORT\s*\/\s*LAGERORT/i, ''));
    const rowText = clean(row.textContent);
    const geo = postalLocation(rawLocation || rowText);
    const location = rawLocation || geo?.postal_code || 'Standort in der Quelle prüfen';

    candidates.push({
      id: 'vebeg:' + (ausnr || targetUrl),
      title,
      location,
      state: geo?.state ?? null,
      state_basis: geo ? 'postal_reference' : 'unknown',
      geo,
      source: 'auction',
      asset_class: 'movable_equipment',
      provider: profile?.name || 'VEBEG',
      source_category: profile?.category || 'public_auction',
      source_type_origin: profile?.curated ? 'curated_catalog' : 'user_declared',
      source_url: targetUrl,
      listing_identity: 'object_url',
      extraction_stage: 'index',
      lot_number: ausnr || null,
      auction_date: auctionDate,
      auction_label: gebotstermin || null,
      expired: !!auctionDate && auctionDate < new Date(now).toISOString().slice(0, 10),
      price_eur: null,
      price_kind: 'sealed_bid_net',
      vat_mode: 'plus_19pct_net',
      buyer_premium_pct: 0,
      pickup_weeks_after_invoice: 3,
      warranty: false,
      documents: [],
      issues: [
        'VEBEG-Verdecktgebot (netto zzgl. 19 % USt.); keine Gewährleistung (warranty: false); Abholung i. d. R. binnen 3 Wochen nach Rechnungsstellung',
      ],
      fetched_at: now,
      description: rowText.slice(0, 700),
      source_text: rowText.slice(0, 64000),
      source_text_complete: rowText.length <= 64000,
      source_text_basis: 'vebeg_list_row',
      provenance: { url, fetched_at: now, extractor: 'vebeg_list' },
    });
  }

  if (
    !candidates.length &&
    !/keine\s+(?:Lose|Ergebnisse|Treffer|Ausschreibungen)|0\s+Treffer/i.test(String(html || ''))
  ) {
    throw new Error('VEBEG-Suchliste enthält keine lesbaren Lose.');
  }

  return {
    candidates,
    next: [],
    links: [],
    documents: [],
    parser: 'vebeg_list',
    scanned_records: rowContainers.length,
    text: null,
  };
}

export function vebegAwardedPricesPage(
  html,
  url = 'https://www.vebeg.de/de/verkauf/zuschlagspreise.htm',
  now = new Date().toISOString(),
) {
  const { document } = parseHTML(String(html || ''));
  const records = [];
  for (const tr of document.querySelectorAll('table tr')) {
    const cells = tr.querySelectorAll('td');
    if (cells.length < 4) continue;
    const lotNumber = clean(cells[0].textContent);
    const dateRaw = clean(cells[1].textContent);
    const description = clean(cells[2].textContent);
    const priceRaw = clean(cells[3].textContent);
    const netEur = deNumber(priceRaw.replace(/\s*(?:EUR|€).*$/i, ''));
    if (!lotNumber || !description || netEur == null) continue;
    records.push({
      lot_number: lotNumber,
      awarded_date: germanDate(dateRaw),
      awarded_date_raw: dateRaw,
      description,
      net_eur: netEur,
      gross_eur: Math.round(netEur * 1.19 * 100) / 100,
      vat_mode: 'plus_19pct_net',
      source_url: url,
      fetched_at: now,
    });
  }
  if (!records.length) {
    throw new Error('VEBEG-Zuschlagspreisliste enthält keine lesbaren Einträge.');
  }
  return {
    records,
    parser: 'vebeg_awarded_prices',
    vat_rate_applied: 0.19,
    reference_only: true,
    source_url: url,
    fetched_at: now,
  };
}
