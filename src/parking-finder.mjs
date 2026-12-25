// Garages and parking spaces for sale, judged by the rent and the monthly fee named in the advert.
import { germanDay } from './point-facts.mjs';
import { errorLines } from './run-report.mjs';
import { feeOf, TYPICAL_PCT } from './commission.mjs';
import { clean, deNumber, withoutNoLeasehold } from './core.mjs';
import { classifiedCards, classifiedOffer, classifiedURL, readPages } from './live-offers.mjs';
import { DECISION_RULE, evaluateInvestmentModel } from './investment-models.mjs';
import {
  isParkingOffer,
  reader as siteReader,
  sparkasseExposes,
  sparkasseList,
} from './market-sources.mjs';

const TERMS = [
  'tiefgaragenstellplatz-kaufen',
  'tiefgaragenstellplatz-verkaufen',
  'tiefgaragenstellplatz-vermietet',
  'stellplatz-zu-verkaufen',
  'stellplatz-kapitalanlage',
  'garage-zu-verkaufen',
  'garage-vermietet-verkaufen',
  'garagen-kapitalanlage',
  'duplex-stellplatz-kaufen',
];
export const PARKING_DETAIL_LIMIT = 150;
// An advert read this recently is not asked for again.
export const PARKING_REUSE_DAYS = 14;
// What an owner pays when the advert is silent: fee of the community and property tax.
const FEE_EUR_MONTH = 20;
const TAX_EUR_YEAR = 30;
const NOT_A_PLOT =
  /blechhalle|isolierte (?:halle|garage)|fertiggarage|blechgarage|container|bausatz|sandwichpaneel|zelt|wohnwagen|carport/i;
const LEASED_LAND = /pachtgarage|pachtland|pachtgrund|pachtvertrag|die pacht|erbpacht|erbbau/i;

// robots.txt closes the lists filtered by price or type, so rentals are sorted out here.
export const parkingPages = (pages = 3) =>
  TERMS.flatMap((term) =>
    Array.from({ length: pages }, (_, i) =>
      classifiedURL({ category: 'garage-lagerraum', code: 197, term, page: i + 1 }),
    ),
  );

const MONEY = String.raw`(\d{1,2}\.\d{3}|\d{1,4}(?:[.,]\d{2})?)(?:,-+)?\s*(?:€|eur\b|euro\b)`;
const amount = (text) => {
  const n = deNumber(text);
  return Number.isFinite(n) ? n : null;
};
// A sum per year, said before the amount ("Jahresmiete") or after it ("im Jahr").
const YEARLY_AFTER =
  /^\s*(?:netto|brutto|kalt)?\s*(?:(?:\/|pro|im|je|per)\s*jahr(?!\p{L})|jährlich|p\.\s?a\.)/iu;
const YEARLY_BEFORE =
  /jahres-?(?:netto|brutto)?-?(?:kalt|grund)?-?(?:miet|pacht|ertrag|einnahm)|jährlich|(?:pro|je|im)\s+jahr\s*:/i;
const perYear = (text, m) => {
  const end = m.index + m[0].length;
  const head = text
    .slice(Math.max(0, m.index - 25), end)
    .split(/[.;!?]\s/)
    .at(-1);
  return (
    YEARLY_AFTER.test(text.slice(end, end + 25)) ||
    (YEARLY_BEFORE.test(head) && !/^\s*(?:\/|pro|im|je)?\s*(?:monat|mtl)/i.test(text.slice(end)))
  );
};
const first = (text, patterns, min, max) => {
  for (const pattern of patterns)
    for (const m of text.matchAll(new RegExp(pattern, 'gi'))) {
      const sum = amount(m[1]);
      const n = sum != null && perYear(text, m) ? Math.round((sum / 12) * 100) / 100 : sum;
      if (n != null && n >= min && n <= max) return n;
    }
  return null;
};

const WORDS = { zwei: 2, drei: 3, vier: 4, fünf: 5 };
const unitsIn = (title) => {
  const m =
    /\b(\d{1,2}|zwei|drei|vier|fünf)\s*x?\s+(?:\p{L}+\s+){0,2}?\p{L}*(?:stellpl|garagen|parker)/iu.exec(
      title ?? '',
    );
  return m ? (WORDS[m[1].toLowerCase()] ?? Number(m[1])) : 1;
};

export function parkingTerms(offer) {
  // The dots of "ca." and "p. a." end no sentence.
  const text = clean(`${offer.title}. ${offer.text}`)
    .replace(/\bca\./gi, 'ca')
    .replace(/\bp\.\s?a\./gi, 'jährlich');
  const rent = first(
    text,
    [
      String.raw`(?:grundmiete|kaltmiete|nettomiete|mieteinnahmen?|miete|vermietet|mietpreis)[^.;!?\d]{0,45}?${MONEY}`,
      String.raw`${MONEY}\s*(?:miete|kaltmiete|vermietet)`,
      String.raw`${MONEY}\s*(?:im monat|pro monat|monatlich|mtl\.?|\/\s*monat)[^.;!?\d]{0,20}(?:miet|vermietet)`,
    ],
    15,
    400,
  );
  const fee = first(
    text,
    [
      String.raw`(?:hausgeld|wohngeld|hausgeldzahlung|nebenkosten|bewirtschaftungskosten|nk)\b[^.;!?\d]{0,45}?${MONEY}`,
      String.raw`${MONEY}[^.;!?\d]{0,12}(?:hausgeld|wohngeld)`,
    ],
    3,
    150,
  );
  // "Zwei Stellplätze, 100 € je Stellplatz": the price covers all of them, the rent only one.
  const units = unitsIn(offer.title);
  const per_unit =
    units > 1 &&
    // Dealer pages with a count field name totals.
    !/Anzahl der (?:Stellplätze|Garagen|Parkhaus-Boxen)/i.test(text) &&
    /(?:pro|je|jeder?)\s+(?:stellplatz|garage|platz|einheit)/i.test(text) &&
    !/preis\s+(?:versteht sich\s+)?(?:pro|je)\b|\bje\s+\d{1,2}\.\d{3}/i.test(text);
  const times = per_unit ? units : 1;
  return {
    units,
    rent_eur_month: rent && rent * times,
    fee_eur_month: fee && fee * times,
    leased_land: LEASED_LAND.test(withoutNoLeasehold(text)),
  };
}

// Exit at the price paid: parking spaces are held for the rent, not for a gain.
function returns(offer, terms, price, budget_eur) {
  const fee = feeOf({ ...offer, price_eur: price });
  const result = evaluateInvestmentModel({
    model: 'garage_parking_hold',
    parameters: {
      purchase_price_eur: price + (fee?.eur ?? 0),
      state: offer.state ?? 'unknown',
      monthly_rent_eur: terms.rent_eur_month,
      diy_refurb_eur: 0,
      diy_hours: 0,
      // A commission named with its amount is already in the price.
      broker_percent:
        !fee &&
        /mit provision|käuferprovision:?\s*\d|courtage/i.test(`${offer.details} ${offer.text}`)
          ? TYPICAL_PCT
          : 0,
      non_recoverable_opex_eur_year: (terms.fee_eur_month ?? FEE_EUR_MONTH) * 12 + TAX_EUR_YEAR,
      budget_eur,
    },
  });
  return {
    capital_eur: result.equity_required_eur,
    base_irr_pct: result.irr_base_pct,
    stress_irr_pct: result.irr_stress_pct,
  };
}

const passesRule = (r, budget_eur) =>
  r.base_irr_pct >= DECISION_RULE.base_irr_min_pct &&
  r.stress_irr_pct >= DECISION_RULE.stress_irr_min_pct &&
  r.capital_eur <= budget_eur;

export function judgeParking(offer, { budget_eur = 25000 } = {}) {
  const terms = parkingTerms(offer);
  const row = {
    url: offer.url,
    title: offer.title,
    location: offer.location,
    price_eur: offer.price_eur,
    ...terms,
    notes: [],
  };
  if (offer.unavailable) return { ...row, verdict: 'nicht mehr verfügbar' };
  if (terms.leased_land) {
    // The building falls to the land owner in the end, so a yield without that end would mislead.
    row.notes.push('Boden ist gepachtet oder Erbbaurecht: Am Ende der Laufzeit bleibt wenig.');
    return { ...row, verdict: 'abgelehnt' };
  }
  if (!terms.rent_eur_month) return { ...row, verdict: 'nicht prüfbar' };
  if (terms.units > 1) row.notes.push(`${terms.units} Plätze: Gilt der Preis für alle zusammen?`);
  if (terms.fee_eur_month == null)
    row.notes.push(`Hausgeld nicht genannt, mit ${FEE_EUR_MONTH} € im Monat gerechnet.`);
  const at_price = returns(offer, terms, offer.price_eur, budget_eur);
  // Highest price that still meets the rule, in steps of 100 EUR.
  let max = 0;
  for (let p = 500; p <= offer.price_eur; p += 100)
    if (passesRule(returns(offer, terms, p, budget_eur), budget_eur)) max = p;
  const verdict = passesRule(at_price, budget_eur)
    ? 'besteht'
    : max >= offer.price_eur * 0.8
      ? 'nur bis Höchstpreis'
      : 'abgelehnt';
  return { ...row, ...at_price, max_price_eur: max || null, verdict };
}

// The other way round: the lowest monthly rent at which the asking price meets the rule, and the
// highest price a given rent bears.
export function rentNeeded(offer, { budget_eur = 25000 } = {}) {
  const terms = parkingTerms(offer);
  for (let rent = 10; rent <= 1000; rent += 5) {
    const got = returns(offer, { ...terms, rent_eur_month: rent }, offer.price_eur, budget_eur);
    if (passesRule(got, budget_eur)) return rent;
  }
  return null;
}
export function priceBorne(offer, rent_eur_month, { budget_eur = 25000 } = {}) {
  const terms = { ...parkingTerms(offer), rent_eur_month };
  let max = 0;
  for (let p = 500; p <= budget_eur; p += 100)
    if (passesRule(returns(offer, terms, p, budget_eur), budget_eur)) max = p;
  return max;
}

// Adverts of the last run that are still young enough, by address. Older files have only the
// judged rows; these are dated with the file.
function known(earlier, today) {
  const fresh = (day) =>
    day && (Date.parse(today) - Date.parse(day)) / 86_400_000 <= PARKING_REUSE_DAYS;
  const rows = earlier?.adverts
    ? earlier.adverts
    : (earlier?.offers ?? []).map((row) => ({ url: row.url, read_at: earlier.at, row }));
  return new Map(rows.filter((x) => fresh(x.read_at)).map((x) => [x.url, x]));
}

export const PARKING_EXPOSES = 60;
const SAVINGS = /^https:\/\/immobilien\.sparkasse\.de\//;
const wanted = (o, budget_eur) =>
  o.price_eur >= 2500 && o.price_eur <= budget_eur && !NOT_A_PLOT.test(o.title);

// Parking offers of the savings banks, with what their exposés say about rent and fee.
export async function sparkasseParking({
  budget_eur,
  earlier = [],
  today,
  fetcher,
  pauseMs = 2000,
}) {
  const read = siteReader('sparkasse', { fetcher, pauseMs });
  const rows = (await sparkasseList(read, { budget_eur })).filter(
    (o) => isParkingOffer(o) && wanted(o, budget_eur),
  );
  const offers = await sparkasseExposes(rows, read, {
    budget_eur,
    fetcher,
    pauseMs,
    earlier,
    today,
    max: PARKING_EXPOSES,
  });
  return { offers, errors: read.errors };
}

// The same place at the same price is the same space offered on both sites.
const spot = (o) =>
  `${/\b\d{5}\b/.exec(o.location ?? '')?.[0] ?? clean(o.location).toLowerCase()} ${o.price_eur}`;

export async function findParking({
  budget_eur = 25000,
  pages = 3,
  reader = readPages,
  earlier = null,
  today = germanDay(),
  sparkasse = null,
} = {}) {
  const lists = await reader(parkingPages(pages), classifiedCards);
  const cards = [
    ...new Map(lists.pages.flatMap((p) => p.value).map((card) => [card.id, card])).values(),
  ].filter(
    (c) => c.price_eur >= 2500 && c.price_eur <= budget_eur && !NOT_A_PLOT.test(`${c.title}`),
  );
  const remembered = known(earlier, today);
  const seen = new Map([...remembered].filter(([url]) => !SAVINGS.test(url)));
  const banked = new Map([...remembered].filter(([url]) => SAVINGS.test(url)));
  // A changed price on the list means the advert has to be read again.
  const old = cards.flatMap((c) => {
    const x = seen.get(c.url);
    return x && (x.advert ?? x.row).price_eur === c.price_eur ? [x] : [];
  });
  const have = new Set(old.map((x) => x.url));
  const fresh = cards.filter((c) => !have.has(c.url));
  const details = await reader(
    fresh.slice(0, PARKING_DETAIL_LIMIT).map((c) => c.url),
    classifiedOffer,
  );
  const adverts = [
    ...old,
    ...details.pages
      .filter((p) => p.value)
      .map((p) => ({ url: p.url ?? p.value.url, read_at: today, advert: p.value })),
  ];
  // A list or advert that could not be read is no sale: keep what was read before, marked as old.
  const listed = lists.pages.some((p) => p.value.length);
  const errors = [...lists.errors, ...details.errors];
  if (!listed && !lists.errors.length)
    errors.push({ url: 'Kleinanzeigen', error: 'Keine Anzeigen erkannt (Seitenaufbau prüfen).' });
  const failed = !listed || lists.errors.length > 0;
  // Savings banks: offers in budget, without those the portal already has.
  const bank = sparkasse
    ? await sparkasse({
        budget_eur,
        today,
        earlier: [...banked.values()].flatMap((x) => x.advert ?? []),
      })
    : { offers: [], errors: [] };
  errors.push(...bank.errors);
  const elsewhere = new Set(adverts.map((x) => spot(x.advert ?? x.row)));
  const offered = bank.offers.filter((o) => isParkingOffer(o) && wanted(o, budget_eur));
  const own = offered.filter((o) => !elsewhere.has(spot(o)));
  adverts.push(...own.map((o) => ({ url: o.url, read_at: today, advert: o })));
  const bankDown = !sparkasse || bank.errors.some((e) => !e.limit);
  const got = new Set(adverts.map((x) => x.url));
  const unread = new Set(details.errors.map((e) => e.url));
  const kept = [...seen.values()].filter(
    (x) =>
      !got.has(x.url) &&
      (failed || unread.has(x.url)) &&
      (x.advert ?? x.row).price_eur <= budget_eur,
  );
  kept.push(
    ...[...banked.values()].filter(
      (x) => !got.has(x.url) && bankDown && (x.advert ?? x.row).price_eur <= budget_eur,
    ),
  );
  const order = ['besteht', 'nur bis Höchstpreis', 'nicht prüfbar', 'abgelehnt'];
  const offers = [...adverts, ...kept]
    .filter((x) => x.row || x.advert.price_eur)
    .map((x) => {
      const { stale_since: _, ...row } = x.row ?? judgeParking(x.advert, { budget_eur });
      return kept.includes(x) ? { ...row, stale_since: x.read_at } : row;
    })
    .filter((o) => order.includes(o.verdict))
    .sort(
      (a, b) =>
        order.indexOf(a.verdict) - order.indexOf(b.verdict) ||
        (b.base_irr_pct ?? -99) - (a.base_irr_pct ?? -99),
    );
  return {
    cards: cards.length,
    sparkasse: own.length,
    doubles: offered.length - own.length,
    read: details.pages.length,
    reused: old.length,
    unread: Math.max(0, fresh.length - PARKING_DETAIL_LIMIT),
    adverts: [...adverts, ...kept],
    stale: kept.length,
    offers,
    errors,
  };
}

const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const pct = (n) => (n == null ? '–' : `${n.toFixed(1).replace('.', ',')} %`);

export function parkingMarkdown({
  cards,
  read,
  reused = 0,
  unread = 0,
  stale = 0,
  sparkasse = 0,
  offers,
  errors,
}) {
  const priced = offers.filter((o) => o.rent_eur_month);
  return [
    '# Stellplätze und Garagen zum Vermieten',
    '',
    `${cards} Angebote gefunden, ${read} Anzeigen gelesen, ${reused} aus dem letzten Lauf übernommen, ${unread} nicht gelesen, ${priced.length} nennen eine Miete.`,
    ...(sparkasse ? [`Dazu ${sparkasse} Angebote der Sparkasse.`] : []),
    ...(stale
      ? [`${stale} Anzeigen stammen aus einem früheren Lauf (alter Stand, nicht neu gelesen).`]
      : []),
    '',
    `Regel: im Plan mindestens ${DECISION_RULE.base_irr_min_pct} % im Jahr nach Steuern, im schlechten Fall mindestens ${DECISION_RULE.stress_irr_min_pct} %. Gerechnet wird mit Verkauf nach zehn Jahren zum Kaufpreis, ohne Wertzuwachs.`,
    '',
    '| Urteil | Anzeige | Ort | Preis | Miete | Hausgeld | Kapital | Plan | schlechter Fall | Höchstpreis |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...priced.map(
      (o) =>
        `| ${o.verdict}${o.stale_since ? ` (alter Stand ${o.stale_since})` : ''} | [${o.title.replace(/[|[\]]/g, ' ').slice(0, 70)}](${o.url}) | ${o.location} | ${eur(o.price_eur)} | ${eur(o.rent_eur_month)} | ${eur(o.fee_eur_month)} | ${eur(o.capital_eur)} | ${pct(o.base_irr_pct)} | ${pct(o.stress_irr_pct)} | ${eur(o.max_price_eur)} |`,
    ),
    '',
    `${offers.length - priced.length} Anzeigen ohne genannte Miete stehen in daten.json.`,
    '',
    '- Miete und Hausgeld stammen aus dem Anzeigentext und können falsch zugeordnet sein: Anzeige immer selbst lesen.',
    '- Vor dem Kauf: Mietvertrag, letzte drei Hausgeldabrechnungen, Rücklage, Protokolle der Eigentümerversammlung, Maße, Grundbuch.',
    '- Ohne Prozentzahl: Boden nur gepachtet oder Erbbaurecht.',
    '- Bei Duplexparkern kostet eine neue Hebeanlage je Platz mehrere tausend Euro.',
    ...(errors.length ? ['', `${errors.length} Seiten waren nicht lesbar:`] : []),
    ...errorLines(errors, { shown: 10, bullet: '  - ' }),
    '',
  ].join('\n');
}
