// Searches all of Baden-Württemberg for cheap garden plots whose parcel lies in an area where a
// garden house is allowed, and says what such a plot must be worth for its price to pay.
import { fromUTM } from './cadastre.mjs';
import { evaluateGarden, paidPrices, parseGarden } from './garden-deals.mjs';
import { buildingsOn, landOf, planned } from './garden-zones.mjs';
import {
  classifiedCards,
  classifiedOffer,
  portalCards,
  portalURL,
  readPages,
  noCards,
} from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge, youngerThan } from './offer-age.mjs';
import { samePlots } from './plot-finder.mjs';

const TERMS = [
  'gartengrundstück',
  'freizeitgrundstück',
  'gartenhausgebiet',
  'streuobstwiese',
  'wiesengrundstück',
  'verwildertes-grundstück',
];
const NOT_WANTED = /pacht|miet|suche|gesuch|stellplatz|garage|bauplatz|baugrundstück|haushälfte/i;
const USEFUL = ['Gartenhausgebiet', 'Bauland', 'Bauland geplant'];
// Official values of garden house areas in Weinstadt (2017/18), low end. No newer list is free.
const OFFICIAL_LOW = [
  {
    postcodes: /^71384/,
    value: 12,
    source: 'Richtwerte Weinstadt 2017/18; Karte 2020 zeigt 17 €/m²',
  },
];
export const DETAIL_LIMIT = 100;

// The site closes addresses with a price filter to programs, so prices are filtered here.
export const gardenPages = (pages = 4) =>
  TERMS.flatMap((term) =>
    Array.from(
      { length: pages },
      (_, i) =>
        `https://www.kleinanzeigen.de/s-grundstuecke-garten/baden-wuerttemberg/${i ? `seite:${i + 1}/` : ''}${encodeURIComponent(term)}/k0c207l7970`,
    ),
  );

const portalPages = (budget_eur, pages = 7) =>
  Array.from({ length: pages }, (_, i) => portalURL('baden-wuerttemberg', i + 1, budget_eur));

const model = (offer, value, budget_eur) =>
  evaluateGarden({
    price_eur: offer.price_eur,
    area_m2: offer.area_m2,
    plain_value_m2: value,
    paid_q25_m2: value * 0.75,
    value_is_paid: true,
    budget_eur,
  });

// The lowest value per square metre at which the advertised price satisfies the decision rule.
export function neededValue(offer, budget_eur = 30000) {
  for (let v = 1; v <= 60; v += 0.5) if (model(offer, v, budget_eur).verdict === 'PASS') return v;
  return null;
}

export function judgeGarden({ offer, how, matches, budget_eur = 30000 }) {
  const hits = matches.filter((m) => m.kind);
  const sure = matches.length === 1;
  if (!matches.length)
    return { verdict: 'UNKNOWN', reasons: ['Flurstück nicht gefunden: Verkäufer danach fragen.'] };
  if (!hits.length)
    return {
      verdict: 'REJECT',
      reasons: ['Kein Gartenhausgebiet und kein Bauland: Wert einer Wiese, rund 1 bis 3 €/m².'],
    };
  if (!sure)
    return {
      verdict: 'UNKNOWN',
      reasons: [
        `${matches.length} Flurstücke passen (${how}), davon ${hits.length} mit Baurecht im Plan: erst die Flurstücksnummer erfragen.`,
      ],
    };
  const [{ kind }] = hits;
  const needed = neededValue(offer, budget_eur);
  const reasons = [
    `Der Flächennutzungsplan zeigt dort: ${kind}.`,
    ...(how === 'Fläche'
      ? ['Flurstück nur über Fläche und Ort gefunden: Nummer vom Verkäufer bestätigen lassen.']
      : []),
  ];
  if (kind !== 'Gartenhausgebiet')
    return {
      verdict: 'UNKNOWN',
      needed_value_m2: needed,
      reasons: [...reasons, 'Bebauungsplan, Zufahrt und Grund des billigen Preises prüfen.'],
    };
  const paid = paidPrices(offer.location);
  const official = OFFICIAL_LOW.find((x) => x.postcodes.test(offer.location || ''));
  const value = paid?.q25 ?? official?.value ?? null;
  reasons.push(
    needed
      ? `Der Preis trägt sich erst ab einem Wert von ${needed} €/m².`
      : 'Der Preis trägt sich bei keinem üblichen Wert.',
  );
  if (value == null)
    return {
      verdict: needed && needed <= 20 ? 'UNKNOWN' : 'REJECT',
      needed_value_m2: needed,
      reasons: [
        ...reasons,
        'Richtwert für Gartenhausgebiete bei der Gemeinde oder in BORIS nachsehen.',
      ],
    };
  const good = model(offer, value, budget_eur);
  // Steep, overgrown or shaded plots reach less than the low end of the list.
  const poor = model(offer, value * 0.75, budget_eur);
  return {
    verdict: poor.verdict === 'PASS' ? 'PASS' : good.max_purchase_price_eur ? 'MAX_BID' : 'REJECT',
    needed_value_m2: needed,
    value_m2: value,
    value_source: paid?.source ?? official.source,
    max_price_eur: good.max_purchase_price_eur ?? null,
    max_price_poor_eur: poor.max_purchase_price_eur ?? null,
    model: { base: good.base, stress: good.stress },
    reasons: [
      ...reasons,
      `Bei ${value} €/m² höchstens ${good.max_purchase_price_eur ?? 0} €, bei Hang oder Wildwuchs höchstens ${poor.max_purchase_price_eur ?? 0} €.`,
    ],
  };
}

// Parcel, buildings, zoning plan and landscape protection of one offer. Null without one clear
// parcel: then nothing official is known.
export async function gardenFacts(offer, fetcher, protection) {
  const land = await landOf(offer, fetcher);
  const parcels = land.matches.length === 1 ? land.matches[0] : null;
  const ring = parcels?.[0].ring;
  const at = ring ? fromUTM(ring[0], 32) : null;
  const point = at ? { latitude: at.lat, longitude: at.lon } : offer.exact;
  const facts = { protected: point ? await protection(point) : null };
  if (!parcels) return facts;
  let buildings = 0;
  const kinds = [];
  for (const parcel of parcels) {
    buildings += await buildingsOn(parcel, fetcher);
    const zones = (await planned(parcel, fetcher)).filter((z) => z.share_pct >= 50);
    kinds.push(zones.find((z) => USEFUL.includes(z.kind))?.kind);
  }
  return {
    ...facts,
    parcels: parcels.map((p) => p.number),
    buildings,
    planned: true,
    zone: kinds.every(Boolean) ? kinds[0] : null,
  };
}

// Parcel and land-use plan of one garden offer (Baden-Württemberg), and the verdict.
export async function checkGarden(offer, fetcher, budget_eur = 30000) {
  const land = await landOf(offer, fetcher);
  const matches = [];
  for (const parcels of land.matches.slice(0, 30)) {
    const zones = [];
    for (const parcel of parcels)
      zones.push((await planned(parcel, fetcher)).filter((z) => z.share_pct >= 50));
    // Every parcel of the offer has to lie in such an area.
    const kinds = zones.map((z) => z.find((x) => USEFUL.includes(x.kind))?.kind);
    const { lat, lon } = fromUTM(parcels[0].ring[0], 32);
    matches.push({
      parcels: parcels.map(({ number, district, area_m2: a }) => ({
        number,
        district,
        area_m2: a,
      })),
      at: { lat, lon },
      kind: kinds.every(Boolean) ? kinds[0] : null,
      zones: zones.flat(),
    });
  }
  return {
    offer,
    how: land.how,
    matches,
    ...judgeGarden({ offer, how: land.how, matches, budget_eur }),
  };
}

export async function findGardens({
  budget_eur = 30000,
  pages = 4,
  max_age_days = null,
  fetcher = fetchPublic,
  pauseMs = 900,
} = {}) {
  const read = { fetcher, workers: 2, pauseMs };
  const list = await readPages(gardenPages(pages), classifiedCards, read);
  const portal = await readPages(portalPages(budget_eur), portalCards, read);
  const cards = samePlots(withAge([...list.pages, ...portal.pages].flatMap((x) => x.value)));
  // Cheapest per square metre first, because the site refuses long runs.
  const wanted = youngerThan(cards, max_age_days)
    .filter(
      (c) =>
        c.latitude != null &&
        c.price_eur >= 500 &&
        c.price_eur <= budget_eur &&
        c.area_m2 >= 300 &&
        c.price_eur / c.area_m2 <= 16 &&
        !NOT_WANTED.test(c.title),
    )
    .sort((a, b) => a.price_eur / a.area_m2 - b.price_eur / b.area_m2)
    .slice(0, DETAIL_LIMIT);
  const byURL = new Map(wanted.map((c) => [c.url, c]));
  const [brief, full] = [wanted.filter((c) => c.brief), wanted.filter((c) => !c.brief)];
  const details = await readPages(
    full.map((c) => c.url),
    classifiedOffer,
    read,
  );
  details.pages.push(...brief.map((c) => ({ url: c.url, value: c })));
  const errors = [
    ...list.errors,
    ...noCards('Kleinanzeigen', list),
    ...portal.errors,
    ...noCards('immobilo.de', portal),
    ...details.errors,
  ];
  const candidates = [];
  for (const { url, value } of details.pages) {
    if (!value || value.unavailable) continue;
    const { latitude, longitude, area_m2, price_eur, location, age_days, old_price_eur } =
      byURL.get(url);
    const offer = {
      ...parseGarden({ ...value, url, latitude, longitude, area_m2, price_eur, location }),
      age_days,
      old_price_eur: old_price_eur ?? value.old_price_eur ?? null,
    };
    if (offer.kind !== 'sale' || offer.per_unit_price || offer.blockers.length) continue;
    try {
      candidates.push(await checkGarden(offer, fetcher, budget_eur));
    } catch (e) {
      errors.push({ url, error: String(e.message || e).slice(0, 200) });
    }
  }
  const rank = { PASS: 0, MAX_BID: 1, UNKNOWN: 2, REJECT: 3 };
  const named = (c) => (c.matches.length === 1 && c.matches[0].kind ? 0 : 1);
  candidates.sort(
    (a, b) =>
      rank[a.verdict] - rank[b.verdict] ||
      named(a) - named(b) ||
      a.offer.price_eur / a.offer.area_m2 - b.offer.price_eur / b.offer.area_m2,
  );
  return { cards: cards.length, candidates, errors };
}

const NAMES = {
  PASS: 'besteht',
  MAX_BID: 'nur bis Höchstpreis',
  UNKNOWN: 'nicht prüfbar',
  REJECT: 'abgelehnt',
};
const euro = (v) => `${Math.round(v).toLocaleString('de-DE')} €`;

export function gardensMarkdown({ cards, candidates, errors }) {
  const shown = candidates.filter((c) => c.verdict !== 'REJECT' && c.matches.length);
  const line = (c) => {
    const one = c.matches.length === 1 ? c.matches[0] : null;
    return `| ${NAMES[c.verdict]} | [${c.offer.title.replace(/[|[\]]/g, ' ')}](${c.offer.url}) | ${c.offer.location} | ${euro(c.offer.price_eur)} | ${c.offer.area_m2} m² | ${one ? one.parcels.map((p) => `${p.district} ${p.number}`).join(', ') : `${c.matches.length} möglich`} | ${c.needed_value_m2 ? `${c.needed_value_m2} €/m²` : '–'} | ${c.max_price_eur ? euro(c.max_price_eur) : '–'} |`;
  };
  return [
    '# Gärten mit Baurecht für ein Gartenhaus (Baden-Württemberg)',
    '',
    `${cards} Anzeigen gelesen, ${candidates.length} billige Gärten und Wiesen im Kataster und Flächennutzungsplan geprüft.`,
    '',
    '| Urteil | Anzeige | Ort | Preis | Fläche | Flurstück | trägt sich ab | Höchstpreis |',
    '|---|---|---|---|---|---|---|---|',
    ...shown.map(line),
    '',
    ...shown
      .filter((c) => c.matches.length === 1)
      .flatMap((c) => [`## ${c.offer.title}`, '', ...c.reasons.map((r) => `- ${r}`), '']),
    ...(candidates.some((c) => ['PASS', 'MAX_BID'].includes(c.verdict))
      ? []
      : ['Kein Angebot trägt nachweislich seinen Preis.', '']),
    '- Vor dem Kauf: Bebauungsplan mit Baufenster, Hang, Zufahrt, Leitungen und Grundbuch. Ein Flächennutzungsplan allein gibt kein Baurecht.',
    '- Ohne unabhängige Gegenprüfung nach AGENTS.md keine Empfehlung.',
    ...(errors.length
      ? ['', '## Nicht lesbar', '', ...errors.map((e) => `- ${e.url}: ${e.error}`)]
      : []),
    '',
  ].join('\n');
}
