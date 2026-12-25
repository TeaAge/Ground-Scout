// Used vehicles and machines from public sales: what was really paid at VEBEG against what private
// adverts ask. Running bids and minimum offers are never read as final prices.
import { errorLines } from './run-report.mjs';
import { classifiedCards, quantile } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { BUSINESS_RULE } from './service-business.mjs';
import { vebegAwardedPricesPage, vebegGroupURL, vebegListPage } from './vebeg-adapter.mjs';
import { ZOLL_CATEGORIES, zollCategoryPage } from './zoll-adapter.mjs';

export const VEBEG_PRICES_URL = 'https://www.vebeg.de/de/verkauf/zuschlagspreise.htm';
const VEBEG_LOT_GROUPS = [1070, 1080, 1799];
const ZOLL_GROUPS = ['zoll_trailer', 'zoll_agri', 'zoll_trucks'];
export const MARKET_FETCH_LIMIT = 10;
export const MIN_COMPARISONS = 5;
const FEW_SALES = 10;
// Paid far below the adverts usually means older or plainer vehicles than the advertised ones.
const DOUBTFUL_RATIO = 0.6;
// Advert prices are asking prices; this share of them is counted as proceeds.
export const SALE_SHARE = 0.85;

// Assumed costs for fetching and making ready, and own hours, per kind.
const KINDS = {
  van: { costs_eur: 1000, hours: 16 },
  trailer: { costs_eur: 300, hours: 8 },
  machine: { costs_eur: 1200, hours: 24 },
};

// `lot` matches VEBEG titles, `zoll` the looser Zoll-Auktion titles; `ad` and `not` pick adverts.
export const GROUPS = [
  {
    id: 'custom',
    name: 'Ford Transit Custom 2,0 Kasten',
    kind: 'van',
    lot: /^Lkw Ford Transit Custom 2,0\b.*Kasten/i,
    zoll: /transit custom.*kasten/i,
    query: 'ford-transit-custom-kasten-2019',
    ad: /custom/i,
    not: /camper|wohnmobil/i,
    min_eur: 3000,
  },
  {
    id: 'transit',
    name: 'Ford Transit 2,2 Kasten',
    kind: 'van',
    lot: /^Lkw Ford Transit 2,2 TDCI (?:Hochraum-)?Kasten/i,
    zoll: /transit(?!.*(?:custom|connect|pritsche|kipper|kombi|doka)).*kasten/i,
    query: 'ford-transit-kasten-2.2-hochraum',
    ad: /transit/i,
    not: /custom|connect|elektro|motorschaden|camper/i,
    min_eur: 1500,
  },
  {
    id: 'crafter',
    name: 'VW Crafter Kasten',
    kind: 'van',
    lot: /^Lkw VW Crafter(?!.*(?:Pritsche|Doppelkabine)).*Kasten/i,
    zoll: /crafter(?!.*(?:pritsche|doppel|doka|kombi|kipper)).*kasten/i,
    query: 'vw-crafter-35-hochraum-2015',
    ad: /crafter/i,
    not: /e- ?35|mietwagen|autovermiet|camper|womo|koffer|pritsche|kombi|doppel/i,
    min_eur: 3000,
  },
  {
    id: 'sprinter',
    name: 'Mercedes Sprinter 31x CDI Kasten',
    kind: 'van',
    lot: /^(?:Lkw )?Mercedes 31\d CDI Sprinter (?:Hochraum-)?Kasten(?!.*4x4)/i,
    zoll: /sprinter(?!.*(?:pritsche|doppel|doka|kombi|kipper|4x4)).*kasten/i,
    query: 'mercedes-sprinter-316-cdi-kasten',
    ad: /sprinter/i,
    not: /camper|womo|koffer|pritsche|kombi|doppel|4x4|miet/i,
    min_eur: 3000,
  },
  {
    id: 'tandem',
    name: 'Tandem-Anhänger Pritsche Saris/Humbaur',
    kind: 'trailer',
    lot: /^Tandem-Anhänger Pritsche (?:Saris|Humbaur)/i,
    zoll: /(?:saris|humbaur)(?!.*(?:kipp|tieflad|koffer)).*tandem|tandem(?!.*(?:kipp|tieflad|koffer)).*(?:saris|humbaur)/i,
    query: 'saris-tandem-anhaenger',
    ad: /saris/i,
    not: /kipper|koffer|autotransport|kubota|hochlader von|\bK[13] |miet/i,
    min_eur: 400,
  },
  {
    id: 'single',
    name: '1-Achsanhänger Pritsche Saris/Humbaur',
    kind: 'trailer',
    lot: /^(?:Pkw-)?1-Achsanhänger Pritsche (?:Saris|Humbaur)/i,
    zoll: /1-?achs(?!.*(?:kipp|tieflad|koffer)).*(?:saris|humbaur)|(?:saris|humbaur).*1-?achs(?!.*(?:kipp|koffer))/i,
    query: 'humbaur-anhaenger-plane-925-kg',
    ad: /humbaur/i,
    not: /miet|3500|hochlader|FTK|tandem/i,
    min_eur: 400,
  },
  {
    id: 'weidemann',
    name: 'Radlader Weidemann 1240',
    kind: 'machine',
    lot: /Weidemann 1240/i,
    zoll: /weidemann 1240/i,
    query: 'weidemann-1240',
    ad: /weidemann.*1240/i,
    not: /pumpe|rahmen|suche|anlass|heck|miet/i,
    min_eur: 8000,
  },
  {
    id: 'zettelmeyer',
    name: 'Radlader Zettelmeyer ZL 1801',
    kind: 'machine',
    lot: /Zettelmeyer ZL ?1801/i,
    zoll: /zettelmeyer.*1801/i,
    query: 'zettelmeyer-zl-1801',
    ad: /1801/,
    not: /suche|miet/i,
    min_eur: 3000,
  },
  {
    id: 'kramer',
    name: 'Teleskoplader Kramer 5007',
    kind: 'machine',
    lot: /Teleskoplader Kramer 5007/i,
    zoll: /kramer 5007/i,
    query: 'kramer-5007',
    ad: /kramer.*5007|5007.*kramer/i,
    not: /suche|miet|schaufel|gabel|reifen/i,
    min_eur: 8000,
  },
  {
    id: 'wacker',
    name: 'Bagger Wacker Neuson 75Z3',
    kind: 'machine',
    lot: /Wacker.*75 ?Z ?3/i,
    zoll: /wacker.*75 ?z ?3/i,
    query: 'wacker-neuson-75z3',
    ad: /75 ?z ?3/i,
    not: /suche|kette$|gummikette|schnellwechsler|miet/i,
    min_eur: 8000,
  },
];

export const marketURL = (group) => `https://www.kleinanzeigen.de/s-${group.query}/k0`;

export function marketPrices(html, group) {
  return classifiedCards(html)
    .filter(
      (c) =>
        group.ad.test(c.title) &&
        !group.not.test(c.title) &&
        !/suche|gesucht/i.test(c.title) &&
        c.price_eur >= group.min_eur,
    )
    .map((c) => c.price_eur);
}

const median = (values) => (values.length ? Math.round(quantile(values, 0.5)) : null);

// Highest gross price that still pays costs and own hours, within the budget.
export function maxPrice(market_eur, group, { budget_eur, rate = BUSINESS_RULE.hourly_rate_eur }) {
  const { costs_eur, hours } = KINDS[group.kind];
  const worth = market_eur * SALE_SHARE - costs_eur - hours * rate;
  return Math.max(0, Math.floor(Math.min(worth, budget_eur - costs_eur) / 10) * 10);
}

export function judgeGroup(group, sales, prices, { budget_eur = 25000 } = {}) {
  const paid_eur = median(sales.map((s) => s.gross_eur));
  const comparable = prices.length >= MIN_COMPARISONS;
  const market_eur = comparable ? median(prices) : null;
  const max_eur = comparable ? maxPrice(market_eur, group, { budget_eur }) : null;
  let verdict = 'kein Vergleich';
  if (comparable && paid_eur != null)
    verdict = max_eur > 0 && paid_eur <= max_eur ? 'lohnt eventuell' : 'lohnt nicht';
  return {
    id: group.id,
    name: group.name,
    sales: sales.length,
    paid_eur,
    adverts: prices.length,
    market_eur,
    ratio: paid_eur && market_eur ? Math.round((paid_eur / market_eur) * 100) / 100 : null,
    max_eur,
    verdict,
    market_url: marketURL(group),
  };
}

export function judgeLot(lot, row) {
  if (row.verdict === 'kein Vergleich') return 'kein Vergleich';
  const standing = lot.current_eur ?? 0;
  return row.verdict === 'lohnt eventuell' && standing <= row.max_eur
    ? 'lohnt eventuell'
    : 'lohnt nicht';
}

// VEBEG runs street, contact person and phone together; only postal code and town are kept.
export const town = (text) =>
  [
    ...String(text ?? '').matchAll(
      /\d{5}\s+[A-ZÄÖÜ][a-zäöüß]+(?:(?:-| a\. ?d\. | am | an der | )[A-ZÄÖÜ][a-zäöüß]+)?/g,
    ),
  ].at(-1)?.[0] ?? '–';

const lotURL = (url) => url.replace(/&SUCH_STARTREC=0&SUCH_NOPAGINATION=1/, '');

const zollLeft = (text) => /(\d+ Tage? \d+ Std\.|\d+ Std\. \d+ Min\.)/.exec(text ?? '')?.[1];

export async function findGoods({
  budget_eur = 25000,
  fetchImpl = fetchPublic,
  pause_ms = 1500,
  market_pause_ms = pause_ms && 4000,
  now = new Date().toISOString(),
} = {}) {
  const errors = [];
  const blocked = new Set();
  // A host that refuses once is not asked again in this run.
  const read = async (url, pause = pause_ms) => {
    const { host } = new URL(url);
    if (blocked.has(host)) return null;
    try {
      const page = await fetchImpl(url, { robots_policy: 'respect' });
      if (page.status && page.status !== 200) throw new Error(`HTTP ${page.status}`);
      return page.text ?? '';
    } catch (error) {
      errors.push({ source: url, error: error.message });
      if (/HTTP 4(01|03|29)|captcha/i.test(error.message)) blocked.add(host);
      return null;
    } finally {
      await new Promise((done) => setTimeout(done, pause));
    }
  };
  const parse = (url, html, parser) => {
    if (html == null) return null;
    try {
      return parser(html);
    } catch (error) {
      errors.push({ source: url, error: error.message });
      return null;
    }
  };

  const sales =
    parse(VEBEG_PRICES_URL, await read(VEBEG_PRICES_URL), (html) =>
      vebegAwardedPricesPage(html, VEBEG_PRICES_URL, now),
    )?.records ?? [];
  const lots = [];
  for (const code of VEBEG_LOT_GROUPS) {
    const url = `${vebegGroupURL(code)}&SUCH_STARTREC=0&SUCH_NOPAGINATION=1`;
    const page = parse(url, await read(url), (html) => vebegListPage(html, url, undefined, now));
    for (const lot of page?.candidates ?? [])
      if (!lot.expired)
        lots.push({
          source: 'VEBEG',
          title: lot.title,
          location: town(lot.location),
          due: lot.auction_label,
          current_eur: null,
          url: lotURL(lot.source_url),
        });
  }
  for (const key of ZOLL_GROUPS) {
    const url = ZOLL_CATEGORIES[key];
    const page = parse(url, await read(url), (html) => zollCategoryPage(html, url, undefined, now));
    for (const lot of page?.candidates ?? [])
      lots.push({
        source: 'Zoll-Auktion',
        title: lot.title,
        location: town(lot.location),
        due: zollLeft(lot.source_text) ? `noch ${zollLeft(lot.source_text)}` : null,
        current_eur: lot.current_bid_eur ?? lot.minimum_offer_eur,
        url: lot.source_url,
      });
  }
  const matched = lots.flatMap((lot) => {
    const group = GROUPS.find((g) => (lot.source === 'VEBEG' ? g.lot : g.zoll).test(lot.title));
    return group ? [{ ...lot, group: group.id }] : [];
  });

  const salesOf = new Map(
    GROUPS.map((g) => [g.id, sales.filter((s) => g.lot.test(s.description))]),
  );
  const lotsOf = (g) => matched.filter((l) => l.group === g.id).length;
  // Kinds with open lots are compared first.
  const wanted = GROUPS.filter((g) => salesOf.get(g.id).length || lotsOf(g))
    .sort((a, b) => Boolean(lotsOf(b)) - Boolean(lotsOf(a)))
    .slice(0, MARKET_FETCH_LIMIT);
  const groups = [];
  for (const group of wanted) {
    const url = marketURL(group);
    const prices =
      parse(url, await read(url, market_pause_ms), (html) => {
        const found = marketPrices(html, group);
        if (!found.length && /captcha/i.test(html)) {
          blocked.add(new URL(url).host);
          throw new Error('Captcha');
        }
        return found;
      }) ?? [];
    groups.push(judgeGroup(group, salesOf.get(group.id), prices, { budget_eur }));
  }
  const order = { 'lohnt eventuell': 0, 'lohnt nicht': 1, 'kein Vergleich': 2 };
  groups.sort((a, b) => order[a.verdict] - order[b.verdict]);
  const judged = matched.map((lot) => {
    const row = groups.find((g) => g.id === lot.group);
    return {
      ...lot,
      max_eur: row?.max_eur ?? null,
      paid_eur: row?.paid_eur ?? null,
      sales: row?.sales ?? 0,
      verdict: row ? judgeLot(lot, row) : 'kein Vergleich',
    };
  });
  judged.sort((a, b) => order[a.verdict] - order[b.verdict]);
  return { budget_eur, sales: sales.length, open_lots: lots.length, groups, lots: judged, errors };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const num = (n) => (n == null ? '–' : n.toFixed(2).replace('.', ','));
const label = (row) =>
  row.verdict === 'lohnt eventuell' ? `lohnt eventuell bis ${eur(row.max_eur)}` : row.verdict;
const bid = (lot) =>
  lot.verdict === 'lohnt eventuell' && lot.source === 'VEBEG'
    ? `${label(lot)} (Gebot netto ${eur(lot.max_eur / 1.19)})`
    : label(lot);

export function goodsMarkdown({ budget_eur, sales, open_lots, groups, lots, errors }) {
  return `${[
    '# Fahrzeuge und Geräte zum Wiederverkaufen',
    '',
    `${sales} Zuschläge von VEBEG gelesen, ${open_lots} offene Lose und Auktionen, ${lots.length} passen zu einer Gruppe. Budget ${eur(budget_eur)}.`,
    '',
    `Höchstpreis brutto = Inseratspreis (Median, Kleinanzeigen) × ${num(SALE_SHARE)} minus angenommene Kosten für Abholung und Herrichtung minus eigene Stunden zu ${BUSINESS_RULE.hourly_rate_eur} €. „Bezahlt“ ist der Median der VEBEG-Zuschläge inklusive 19 % Umsatzsteuer. Vergleich erst ab ${MIN_COMPARISONS} Anzeigen.`,
    '',
    '| Urteil | Gruppe | Zuschläge | bezahlt brutto | Anzeigen | Inseratspreis | bezahlt/Inserat |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...groups.map(
      (g) =>
        `| ${label(g)}${g.ratio < DOUBTFUL_RATIO && g.ratio != null ? ' (fraglich)' : ''} | [${g.name}](${g.market_url}) | ${g.sales}${g.sales < FEW_SALES ? ' (wenige)' : ''} | ${eur(g.paid_eur)} | ${g.adverts} | ${eur(g.market_eur)} | ${num(g.ratio)} |`,
    ),
    '',
    ...(groups.some((g) => g.ratio != null && g.ratio < DOUBTFUL_RATIO)
      ? [
          `„Fraglich“: bezahlt unter ${num(DOUBTFUL_RATIO)} des Inseratspreises. Dann sind die angebotenen Fahrzeuge meist jünger oder besser als die versteigerten; vor einem Gebot Anzeigen mit gleichem Baujahr und Kilometerstand vergleichen.`,
          '',
        ]
      : []),
    '## Offene Lose',
    '',
    '| Urteil | Los | Quelle | Frist | Standort | Gebot jetzt | Zuschläge |',
    '| --- | --- | --- | --- | --- | ---: | ---: |',
    ...lots.map(
      (l) =>
        `| ${bid(l)} | [${l.title.replace(/[|[\]]/g, ' ')}](${l.url}) | ${l.source} | ${l.due ?? '–'} | ${l.location} | ${eur(l.current_eur)} | ${l.sales} |`,
    ),
    '',
    '- Ein laufendes Gebot oder Mindestgebot ist kein Endpreis. Bei Zoll-Auktion dient der VEBEG-Median nur als Anhalt.',
    `- Unter ${FEW_SALES} Zuschlägen ist der Median unsicher. Baujahr, Laufleistung und Schäden unterscheiden die Fahrzeuge stark: Lostext lesen und besichtigen.`,
    '- Inseratspreise sind Forderungen, keine Verkäufe. VEBEG: keine Gewährleistung, Abholung binnen rund drei Wochen.',
    '- Wer wiederholt kauft und verkauft, handelt gewerblich (Gewerbe, Gewährleistung, Steuern).',
    ...(errors.length ? ['', '## Nicht gelesen', '', ...errorLines(errors)] : []),
  ].join('\n')}\n`;
}
