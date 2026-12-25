// Searches all of Baden-Württemberg for cheap garden plots whose parcel lies in an area where a
// garden house is allowed, and says what such a plot must be worth for its price to pay.
import { errorLines } from './run-report.mjs';
import { coarseNote, coarseSlopes, steep } from './coarse-slope.mjs';
import { fromUTM } from './cadastre.mjs';
import { paidPrices, parseGarden, valueModel } from './garden-deals.mjs';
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
import { exactSize, namedParcels, samePlots } from './plot-finder.mjs';
import {
  STATE_NAMES,
  ZONE_CATEGORY,
  ZONE_LIMITS,
  checkZoneGarden,
  namedZones,
  exactPoint,
  gardenNotes,
  limited,
} from './zone-gardens.mjs';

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
// All requests to Kleinanzeigen in one run, lists and adverts together.
export const CLASSIFIED_LIMIT = 100;
const ZONE_DETAILS = 20;
const PORTAL_PAGES = 5;
const ZONE_PLACES = {
  th: ['thueringen', 3548],
  br: ['brandenburg', 7711],
  be: ['berlin', 3331],
  sn: ['sachsen', 3799],
};
const SALE = ['fest', 'start', 'mindest', 'verkehrswert'];
const NOT_A_GARDEN =
  /^\s*suche|gesuch|stellplatz|garage|bauplatz|baugrundstück|haushälfte|wohnung|haus mit|zur pacht|zu verpachten|zu vermieten/i;
const GARDEN_WORD = /garten|freizeit|erholung|wochenend|datsche|wiese|streuobst|grünland/i;

export const zoneListPages = (states) =>
  states.flatMap((state) =>
    ['gartengrundstück', 'freizeitgrundstück'].map(
      (term) =>
        `https://www.kleinanzeigen.de/s-grundstuecke-garten/${ZONE_PLACES[state][0]}/${encodeURIComponent(term)}/k0c207l${ZONE_PLACES[state][1]}`,
    ),
  );

// Offers worth a look in a zone state: land sold as a garden whose place on the map can be found.
export const zoneCandidate = (o, budget_eur) =>
  ZONE_PLACES[o.state] != null &&
  o.price_eur >= 500 &&
  o.price_eur <= budget_eur &&
  o.area_m2 >= 150 &&
  o.area_m2 <= 5000 &&
  (!o.price_kind || SALE.includes(o.price_kind)) &&
  !NOT_A_GARDEN.test(o.title) &&
  (['garten', 'gruen'].includes(o.kind) || GARDEN_WORD.test(o.title)) &&
  Boolean(
    exactPoint(o) ||
    (o.state !== 'be' && (exactSize(o.area_m2) || namedParcels(`${o.title} ${o.text}`).size)) ||
    ['name', 'village'].includes(namedZones(o)?.basis),
  );

async function zoneGardens({ offers, states, budget_eur, fetcher, pauseMs, errors, limits }) {
  const cache = new Map();
  const ask = limited(fetcher, limits);
  const wanted = offers
    .filter((o) => states.includes(o.state) && zoneCandidate(o, budget_eur))
    .sort((a, b) => a.price_eur / a.area_m2 - b.price_eur / b.area_m2);
  const out = [];
  const closed = new Set();
  for (const offer of wanted) {
    if (closed.has(offer.state)) continue;
    try {
      out.push(await checkZoneGarden(offer, ask, { budget_eur, cache }));
    } catch (e) {
      // A service that refused or reached its limit is left alone.
      if (['BLOCKED', 'LIMIT'].includes(e.code)) closed.add(offer.state);
      errors.push({ url: offer.url, error: String(e.message || e).slice(0, 200) });
    }
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return { wanted: wanted.length, out };
}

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

// The lowest value per square metre at which the advertised price satisfies the decision rule.
export function neededValue(offer, budget_eur = 30000) {
  for (let v = 1; v <= 60; v += 0.5)
    if (valueModel(offer, v, budget_eur).verdict === 'PASS') return v;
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
  const good = valueModel(offer, value, budget_eur);
  // Steep, overgrown or shaded plots reach less than the low end of the list.
  const poor = valueModel(offer, value * 0.75, budget_eur);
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
  const judged = judgeGarden({ offer, how: land.how, matches, budget_eur });
  // A hut the advert names counts only if the land register shows a building.
  if (
    matches.length === 1 &&
    matches[0].kind &&
    /laube|bungalow|datsche|gartenhaus|hütte/i.test(`${offer.title} ${offer.text}`)
  ) {
    let buildings = 0;
    for (const parcel of land.matches[0]) buildings += await buildingsOn(parcel, fetcher);
    if (!buildings)
      judged.reasons = [...judged.reasons, 'Hütte nicht im Kataster, Bestandsschutz nicht belegt.'];
  }
  return { offer, how: land.how, matches, ...judged };
}

export async function findGardens({
  budget_eur = 30000,
  pages = 4,
  max_age_days = null,
  fetcher = fetchPublic,
  pauseMs = 900,
  // Adverts of the market run, states with garden zones, and whether Kleinanzeigen is read.
  offers = [],
  states = [],
  classified = true,
  limits = ZONE_LIMITS,
} = {}) {
  const read = { fetcher, workers: 2, pauseMs };
  const classifiedRead = { fetcher, workers: 1, pauseMs: pauseMs && Math.max(pauseMs, 2000) };
  const listed = classified ? gardenPages(pages) : [];
  const zoneListed = classified ? zoneListPages(states) : [];
  const list = await readPages(listed, classifiedCards, classifiedRead);
  const zoneList = await readPages(zoneListed, classifiedCards, classifiedRead);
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
    .slice(
      0,
      states.length
        ? Math.max(
            0,
            Math.min(
              DETAIL_LIMIT,
              CLASSIFIED_LIMIT - listed.length - zoneListed.length - ZONE_DETAILS,
            ),
          )
        : DETAIL_LIMIT,
    );
  const byURL = new Map(wanted.map((c) => [c.url, c]));
  const [brief, full] = [wanted.filter((c) => c.brief), wanted.filter((c) => !c.brief)];
  const details = await readPages(
    full.map((c) => c.url),
    classifiedOffer,
    classifiedRead,
  );
  details.pages.push(...brief.map((c) => ({ url: c.url, value: c })));
  const errors = [
    ...list.errors,
    ...noCards('Kleinanzeigen', list),
    ...portal.errors,
    ...noCards('immobilo.de', portal),
    ...details.errors,
  ];
  const zonePortal = await readPages(
    states.flatMap((state) =>
      Array.from({ length: PORTAL_PAGES }, (_, i) =>
        portalURL(ZONE_PLACES[state][0], i + 1, budget_eur),
      ),
    ),
    portalCards,
    read,
  );
  errors.push(...zoneList.errors, ...zonePortal.errors);
  const zoneCards = withAge([...zoneList.pages, ...zonePortal.pages].flatMap((x) => x.value));
  // Only the advert itself names street, parcel and lease.
  const opened = await readPages(
    zoneCards
      .filter((c) => !c.brief && zoneCandidate({ ...c, kind: 'garten' }, budget_eur))
      .slice(0, ZONE_DETAILS)
      .map((c) => c.url),
    classifiedOffer,
    classifiedRead,
  );
  errors.push(...opened.errors);
  const adverts = new Map(opened.pages.map((p) => [p.url, p.value]));
  const known = samePlots([
    ...offers,
    ...zoneCards.map((c) => {
      const value = adverts.get(c.url);
      return value && !value.unavailable
        ? { ...c, text: value.text, point: value.point, price_kind: 'fest' }
        : c;
    }),
  ]);
  const zones = await zoneGardens({
    offers: known,
    states,
    budget_eur,
    fetcher,
    pauseMs,
    errors,
    limits,
  });
  const candidates = [];
  const seen = new Set(details.pages.map((p) => p.url));
  const market = offers.filter(
    (o) =>
      o.state === 'bw' &&
      ['garten', 'gruen'].includes(o.kind) &&
      SALE.includes(o.price_kind) &&
      o.latitude &&
      o.area_m2 >= 300 &&
      o.price_eur >= 500 &&
      o.price_eur <= budget_eur &&
      !seen.has(o.url) &&
      (exactSize(o.area_m2) || namedParcels(`${o.title} ${o.text}`).size),
  );
  // One count for the whole run: the limit holds per service, not per offer.
  const ask = limited(fetcher, limits);
  for (const o of market) {
    try {
      candidates.push(await checkGarden(parseGarden(o), ask, budget_eur));
    } catch (e) {
      errors.push({ url: o.url, error: String(e.message || e).slice(0, 200) });
    }
  }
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
      candidates.push(await checkGarden(offer, ask, budget_eur));
    } catch (e) {
      errors.push({ url, error: String(e.message || e).slice(0, 200) });
    }
  }
  await coarseGardenSlopes(candidates, zones.out, { fetcher, pauseMs, errors });
  const rank = { PASS: 0, MAX_BID: 1, UNKNOWN: 2, REJECT: 3 };
  const named = (c) => (c.matches.length === 1 && c.matches[0].kind ? 0 : 1);
  candidates.sort(
    (a, b) =>
      rank[a.verdict] - rank[b.verdict] ||
      named(a) - named(b) ||
      a.offer.price_eur / a.offer.area_m2 - b.offer.price_eur / b.offer.area_m2,
  );
  return {
    cards: cards.length,
    candidates,
    ...(states.length ? { zones: zones.out, zone_wanted: zones.wanted } : {}),
    errors,
  };
}

// Shown gardens with one confirmed spot get a rough slope; steep ground takes the cautious value.
export async function coarseGardenSlopes(candidates, zoned, options) {
  const open = [
    ...candidates
      .filter((c) => c.verdict !== 'REJECT' && c.matches.length === 1)
      .map((c) => ({ c, at: c.matches[0].at, area_m2: c.offer.area_m2 })),
    ...zoned
      .filter((c) => c.spot && (c.list || c.max_price_eur))
      .map((c) => ({ c, at: c.spot, area_m2: c.offer.area_m2 })),
  ].filter((x) => x.at);
  const found = await coarseSlopes(
    open.map(({ at, area_m2 }) => ({ ...at, area_m2 })),
    options,
  );
  open.forEach(({ c }, i) => {
    const pct = found[i];
    if (pct === undefined) return;
    c.slope_coarse_pct = pct;
    const note = coarseNote(pct);
    if (note) c.reasons = [...c.reasons, note];
    if (!steep(pct)) return;
    if (c.max_price_poor_eur != null) c.max_price_eur = c.max_price_poor_eur;
    if (c.list === 'Zuerst ansehen') c.list = 'Lohnt eine Rückfrage';
  });
}

const NAMES = {
  PASS: 'besteht',
  MAX_BID: 'nur bis Höchstpreis',
  UNKNOWN: 'nicht prüfbar',
  REJECT: 'abgelehnt',
};
const euro = (v) => `${Math.round(v).toLocaleString('de-DE')} €`;

function zoneSection(zones) {
  const cell = (t) => String(t ?? '').replace(/[|[\]\n]/g, ' ');
  const row = (c) =>
    `| [${cell(c.offer.title).slice(0, 70)}](${c.offer.url}) | ${cell(c.offer.location)} | ${euro(c.offer.price_eur)} | ${c.offer.area_m2} m² | ${c.zone_kind} | ${c.value_m2} €/m² | ${c.share_pct} % | ${c.offer.age_days ?? '–'} | ${c.max_price_eur ? euro(c.max_price_eur) : '–'} | ${cell([...(c.parcels.length ? [c.parcels.join(', ')] : []), ...gardenNotes(c.offer)].join('; '))} |`;
  const table = (list) =>
    list.length
      ? [
          '| Anzeige | Ort | Preis | Fläche | Zone | Wert | Preis/Wert | Tage im Netz | Höchstpreis | Flurstück, Hinweise |',
          '|---|---|---|---|---|---|---|---|---|---|',
          ...list.map(row),
        ]
      : ['Keines.'];
  const counts = Object.entries(Object.groupBy(zones, (c) => c.offer.state)).map(
    ([state, list]) =>
      `| ${STATE_NAMES[state]} | ${list.length} | ${list.filter((c) => c.zone_kind).length} | ${list.filter((c) => c.share_pct < ZONE_LIMITS.share * 100).length} |`,
  );
  const inZone = zones.filter((c) => c.zone_kind);
  return [
    '',
    '# Gartenzonen (Thüringen, Brandenburg, Berlin, Sachsen)',
    '',
    `Kategorie: ${ZONE_CATEGORY}. Kein Angebot gilt damit als bestanden.`,
    '',
    '| Land | geprüft | in Gartenzone | unter 60 % |',
    '|---|---|---|---|',
    ...counts,
    ...['Zuerst ansehen', 'Lohnt eine Rückfrage'].flatMap((name) => [
      '',
      `## ${name}`,
      '',
      ...table(inZone.filter((c) => c.list === name)),
    ]),
    '',
    '## Weitere Treffer in Gartenzonen',
    '',
    ...table(inZone.filter((c) => !c.list)),
    '',
    '## Ohne eindeutige Zone',
    '',
    ...zones
      .filter((c) => !c.zone_kind)
      .map((c) => `- [${cell(c.offer.title).slice(0, 70)}](${c.offer.url}): ${c.reasons[0]}`),
  ];
}

export function gardensMarkdown({ cards, candidates, zones, errors }) {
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
    ...(zones ? zoneSection(zones) : []),
    ...(errors.length ? ['', '## Nicht lesbar', '', ...errorLines(errors)] : []),
    '',
  ].join('\n');
}
