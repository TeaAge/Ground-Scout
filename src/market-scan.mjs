// Reads many plot sources in one run, merges the offers and checks what the data allows.
// A start price or a court value is never treated as a price one can buy at.
import { notForBuilding, plotFaults } from './court-plots.mjs';
import { SOURCES, reader, zvnowArea } from './market-sources.mjs';
import { fetchPublic } from './network.mjs';
import { checkPlots, exactSize } from './plot-finder.mjs';
import { quantile } from './live-offers.mjs';

export const MARKET = {
  // Buyer's premium of the DGA auction houses (DIIA among them) below 20,000 euro.
  auction_fee_pct: 17.85,
  // Plots with a parcel search; each asks several state services.
  check_limit: 30,
  zvnow_details: 80,
  per_kind: 10,
  dates: 25,
  // Parcel search and official values exist in these states (see plot-finder).
  value_states: ['he', 'sn', 'br', 'th', 'mv', 'ni', 'rp', 'nw'],
};

const PLOT_WORD = /grundst|bauplatz|bauland|baugrund|acker|wiese|wald|garten|fläche|land\b/i;
const BUILT =
  /\bmit\s+(?:[\p{L}-]+\s+){0,3}(?:(?:wohn|einfamilien|zweifamilien|mehrfamilien|reihen)?haus)(?![\p{L}])|(?<!un)\bbebaut(?!\s+werden)|abrisshaus|gehöft|resthof|bauernhaus/iu;
const HOUSE =
  /(?:haus|häuser|ruine)(?![\p{L}])|wohnung|\bzimmer|apartment|villa|bungalow|gebäude|hofstelle|datsche|ferienheim|mobilheim|wohnwagen|bauwagen|container/iu;
export function isHouse({ title }) {
  if (BUILT.test(title)) return true;
  if (/wohnung(?![\p{L}])/iu.test(title) && !/grundst|bauplatz|bauland/i.test(title)) return true;
  return !PLOT_WORD.test(title) && HOUSE.test(title);
}

export const WANTED = /^\s*suche\b|gesucht|\bgesuch\b|zu mieten|zur miete|mietgesuch/i;

const KINDS = [
  ['garage', /garage|stellpl|carport|parkplatz/i],
  ['gewerbe', /gewerbe|industrie/i],
  [
    'wald',
    /wald(?!rand|nähe|blick|siedlung|weg)(?=fläche|grundstück|stück|parzelle|ung|\b)|forst|gehölz/i,
  ],
  ['garten', /garten(?!-?wohnung)|freizeitgrundst|erholung|wochenend|datschen/i],
  ['gruen', /wiese|grünland|weide|streuobst|weinberg|grünfläche/i],
  ['acker', /acker|landwirtschaft|land- und forst|agrar/i],
  ['bauplatz', /bauplatz|baugrundst|bauland|baulücke|baureif|wohnbau|baugebiet/i],
];
// The title decides; the text only if the title says nothing.
export function kindOf({ title, text }) {
  for (const [kind, pattern] of KINDS) if (pattern.test(title ?? '')) return kind;
  // A garage or a trade area mentioned in the text does not make the land one.
  for (const [kind, pattern] of KINDS)
    if (!['garage', 'gewerbe'].includes(kind) && pattern.test(text ?? '')) return kind;
  return 'sonstiges';
}

export const perM2 = (o) =>
  o.price_eur > 0 && o.area_m2 > 0 ? Math.round((o.price_eur / o.area_m2) * 100) / 100 : null;

// Same postcode and size: an exact size is the same land, a round one needs the same price too.
export function mergeOffers(offers) {
  const seen = new Map();
  const kept = [];
  for (const o of offers) {
    const keys = [o.url];
    const place = o.postcode ?? o.location?.toLowerCase();
    if (place && o.area_m2) {
      const size = Math.round(o.area_m2);
      if (o.price_eur) keys.push(`${place} ${size} ${o.price_eur}`);
      if (exactSize(size)) keys.push(`${place} ${size}`);
    }
    // Court lists without a size: postcode and court value name the lot.
    if (place && o.price_eur && o.price_kind === 'verkehrswert')
      keys.push(`${place} v${o.price_eur}`);
    const first = keys.map((k) => seen.get(k)).find(Boolean);
    // Within one source only the same address or the same price is a repeat.
    const repeat =
      first &&
      (first.source !== o.source ||
        first.url === o.url ||
        (first.price_eur === o.price_eur && first.area_m2 === o.area_m2));
    if (repeat) {
      if (o.url !== first.url) (first.also ??= []).push(o.url);
      first.area_m2 ??= o.area_m2;
      continue;
    }
    keys.forEach((k) => seen.set(k, o));
    kept.push(o);
  }
  return kept;
}

const MORE_FAULTS = [
  [/verkehrsfläche|wegegrundstück/i, 'Weg- oder Verkehrsfläche.'],
  [/biotop|naturschutzgebiet|kulturdenkmal|bodendenkmal/i, 'Schutz- oder Denkmalauflage genannt.'],
  [/abriss(?:verfügung)?|rückbau/i, 'Abriss oder Rückbau nötig.'],
  [/bebauung ist nicht möglich|nicht bebaubar/i, 'Laut Text nicht bebaubar.'],
  [/im außenbereich/i, 'Außenbereich.'],
  [/landschaftsschutzgebiet/i, 'Landschaftsschutzgebiet.'],
  [/aneignungsrecht|herrenlos/i, 'Nur ein Aneignungsrecht, kein Eigentum.'],
];
export const faultsOf = (o) => {
  const said = `${o.title} ${o.text}`;
  const more = MORE_FAULTS.filter(([pattern]) => pattern.test(said)).map(([, note]) => note);
  return [...new Set([...plotFaults(said), ...more])];
};

export function whyUnchecked(o) {
  if (o.price_kind === 'pacht_jahr') return 'Pacht, kein Kauf.';
  if (!o.price_eur) return 'Kein Preis genannt.';
  if (o.price_kind === 'erbbau') return 'Erbbaurecht: Preis ist kein Kaufpreis für das Land.';
  if (o.price_kind === 'unklar') return 'Preis wohl Platzhalter oder je m².';
  if (!o.area_m2) return 'Fläche fehlt.';
  if (!['bauplatz', 'sonstiges'].includes(o.kind))
    return 'Richtwert fehlt: nur Ort bekannt, Lage des Flurstücks offen.';
  if (o.source === 'hlg') return 'Ab-Preis eines Baugebiets, kein bestimmter Platz.';
  if (notForBuilding(o.title)) return 'Laut Titel kein Bauplatz.';
  if (!o.state || !o.latitude) return 'Richtwert fehlt: Ort nicht zugeordnet.';
  if (!MARKET.value_states.includes(o.state))
    return 'Richtwert fehlt: kein automatischer Dienst für dieses Land.';
  if (o.area_m2 < 250 || o.area_m2 > 5000) return 'Fläche außerhalb der Bauplatzprüfung.';
  if (!exactSize(o.area_m2)) return 'Richtwert fehlt: runde Fläche, Flurstück nicht bestimmbar.';
  return null;
}

export const auctionLike = (o) =>
  o.price_kind === 'start' || ['diia', 'dga'].some((s) => o.url.includes(`${s}.de`));

// Turns the parcel check into a statement about this kind of price.
export function assess(o, result) {
  const { verdict, reasons, max_price_eur: max } = result;
  const limit =
    max && auctionLike(o)
      ? Math.floor(max / (1 + MARKET.auction_fee_pct / 100) / 100) * 100
      : (max ?? null);
  const notPrice = o.price_kind !== 'fest';
  let status = {
    MAX_BID: notPrice ? 'nur bis Höchstgebot' : 'nur bis Höchstpreis',
    MARGINAL: 'knapp',
    UNKNOWN: 'nicht prüfbar',
    REJECT: 'abgelehnt',
  }[verdict];
  const offered = Math.max(o.price_eur ?? 0, o.bid_eur ?? 0);
  if (notPrice && limit !== null && limit < offered) status = 'abgelehnt';
  // A flaw named in the advert outweighs the value map.
  const flaws = o.faults ?? [];
  if (flaws.length && status !== 'abgelehnt') status = 'nicht prüfbar';
  return {
    status,
    max_price_eur: status === 'abgelehnt' || status === 'nicht prüfbar' ? null : limit,
    reasons: flaws.length && status === 'nicht prüfbar' ? [...flaws, ...reasons] : reasons,
  };
}

async function addAreas(offers, read, budget_eur) {
  const open = offers
    .filter((o) => o.source === 'zvnow' && !o.area_m2 && o.price_eur <= budget_eur)
    .slice(0, MARKET.zvnow_details);
  for (const o of open) o.area_m2 = await read.get(o.url, zvnowArea);
}

export async function scanMarket({
  budget_eur = 25000,
  fetcher = fetchPublic,
  pauseMs = 600,
  sources = SOURCES,
  check = MARKET.check_limit,
  checker = checkPlots,
  log = () => {},
} = {}) {
  const errors = [];
  const results = await Promise.all(
    Object.entries(sources).map(async ([name, load]) => {
      const read = reader(name, { fetcher, pauseMs });
      let rows = [];
      try {
        rows = await load(read, { budget_eur, fetcher, pauseMs });
      } catch (e) {
        read.errors.push({ source: name, error: String(e.message || e).slice(0, 200) });
      }
      if (!rows.length && !read.errors.length)
        read.errors.push({ source: name, error: 'Keine Angebote erkannt (Seitenaufbau prüfen).' });
      log(`${name}: ${rows.length} gelesen, ${read.errors.length} Fehler`);
      return { name, rows, read };
    }),
  );
  const all = [];
  const stats = {};
  for (const { name, rows, read } of results) {
    const land = rows.filter((o) => o.land !== false && !isHouse(o) && !WANTED.test(o.title));
    stats[name] = { read: rows.length, land: land.length };
    if (name === 'zvnow') {
      // Sizes are only on the detail pages; lots already listed by zvg-pilot are not asked.
      const known = new Set(all.map((o) => `${o.postcode} v${o.price_eur}`));
      await addAreas(
        land.filter((o) => !known.has(`${o.postcode} v${o.price_eur}`)),
        read,
        budget_eur,
      );
    }
    errors.push(...read.errors);
    all.push(...land.map(({ land: _, ...o }) => ({ ...o, kind: kindOf(o) })));
  }
  // Fuller sources come first, so their entry is the one that stays.
  const order = Object.keys(SOURCES);
  all.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
  const within = (o) => o.price_eur > 0 && o.price_eur <= budget_eur;
  const offers = mergeOffers(all).filter(within);
  for (const [name, s] of Object.entries(stats)) {
    s.in_budget = all.filter((o) => o.source === name && within(o)).length;
    s.unique = offers.filter((o) => o.source === name).length;
    s.errors = errors.filter((e) => e.source === name).length;
  }
  // The middle price per square metre of every kind, including offers above the budget.
  const medians = {};
  for (const kind of new Set(all.map((o) => o.kind))) {
    const rates = all
      .filter((o) => o.kind === kind && o.price_kind === 'fest')
      .map(perM2)
      .filter(Boolean);
    if (rates.length >= 5) medians[kind] = Math.round(quantile(rates, 0.5) * 100) / 100;
  }
  for (const o of offers) {
    o.eur_m2 = perM2(o);
    const reason = whyUnchecked(o);
    Object.assign(o, {
      status: 'nicht prüfbar',
      max_price_eur: null,
      reasons: [reason ?? 'Nicht geprüft: Prüfumfang je Lauf erreicht.'],
      faults: faultsOf(o),
    });
  }
  const todo = offers
    .filter((o) => !whyUnchecked(o))
    .sort((a, b) => a.eur_m2 - b.eur_m2)
    .slice(0, check);
  log(`Richtwertprüfung für ${todo.length} Angebote`);
  const checked = await checker(
    todo.map((o) => ({
      ...o,
      // The parcel check needs a price; its limit does not depend on it.
      price_eur: Math.max(o.price_eur, 1000),
      brief: true,
    })),
    { budget_eur, fetcher, pauseMs: 400 },
  );
  errors.push(...checked.errors.map((e) => ({ source: 'Richtwertprüfung', ...e })));
  const byURL = new Map(offers.map((o) => [o.url, o]));
  for (const c of checked.candidates) {
    const o = byURL.get(c.offer.url);
    const m = c.matches.length === 1 ? c.matches[0] : null;
    Object.assign(o, assess(o, c), {
      ...(c.matches.length
        ? { value_eur_m2: Math.min(...c.matches.map((x) => x.value.eur_m2)) }
        : {}),
      ...(m?.slope_pct != null ? { slope_pct: m.slope_pct } : {}),
    });
  }
  return { budget_eur, stats, medians, offers, errors };
}

export function markNew(offers, earlier) {
  if (!earlier?.length) return offers;
  const known = new Set(earlier.flatMap((o) => [o.url, ...(o.also ?? [])]));
  return offers.map((o) => ({
    ...o,
    is_new: ![o.url, ...(o.also ?? [])].some((url) => known.has(url)),
  }));
}

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const safe = (s) => String(s ?? '').replace(/[|[\]\n]/g, ' ');
const PRICE = {
  fest: '',
  start: 'Startpreis',
  mindest: 'Mindestgebot',
  verkehrswert: 'Verkehrswert',
  unklar: '(Preis unklar)',
  erbbau: '(Erbbaurecht)',
  pacht_jahr: 'Pacht/Jahr',
};
const HEAD = `| Stand | Angebot | Ort | Preis | m² | €/m² | Höchstens | Hinweis |\n| --- | --- | --- | --- | --- | --- | --- | --- |`;
function row(o, median) {
  const hints = [
    median && o.eur_m2 && o.price_kind === 'fest'
      ? `${Math.round((o.eur_m2 / median) * 100)} % der Mitte`
      : null,
    o.value_eur_m2 ? `Richtwert ${o.value_eur_m2} €/m²` : null,
    o.slope_pct != null ? `Hang ${o.slope_pct} %` : null,
    o.deadline ? `Termin ${o.deadline}` : null,
    o.bid_eur ? `Höchstgebot bisher ${euro(o.bid_eur)}` : null,
    o.note,
    ...(o.faults ?? []),
    o.status === 'nicht prüfbar' && !o.faults?.includes(o.reasons[0]) ? o.reasons[0] : null,
  ].filter(Boolean);
  return `| ${o.is_new ? 'NEU, ' : ''}${o.status} | [${safe(o.title).slice(0, 90)}](${o.url}) | ${safe(o.location)} | ${euro(o.price_eur)} ${PRICE[o.price_kind]} | ${o.area_m2 ? num(o.area_m2) : '–'} | ${o.eur_m2 != null ? num(o.eur_m2) : '–'} | ${o.max_price_eur ? euro(o.max_price_eur) : '–'} | ${safe(hints.join('; '))} |`;
}
const table = (list, medians) => [HEAD, ...list.map((o) => row(o, medians[o.kind]))].join('\n');

export function marketMarkdown({ budget_eur, stats, medians, offers, errors }) {
  const passed = offers.filter((o) => /Höchst|knapp/.test(o.status));
  const cheap = (list) =>
    list.sort((a, b) => (a.eur_m2 ?? Infinity) - (b.eur_m2 ?? Infinity)).slice(0, MARKET.per_kind);
  const open = offers.filter((o) => o.status !== 'abgelehnt' && !passed.includes(o));
  const kinds = [...new Set(open.map((o) => o.kind))].sort();
  const sections = kinds.flatMap((kind) => {
    const list = cheap(open.filter((o) => o.kind === kind && o.price_kind === 'fest'));
    if (!list.length) return [];
    return [
      `## ${kind}${medians[kind] ? ` (Mitte aller gelesenen Angebote ${num(medians[kind])} €/m²)` : ''}`,
      table(list, medians),
    ];
  });
  // Bids and court dates: by date, since their number says nothing about what will be paid.
  const soonest = open
    .filter((o) => ['start', 'mindest', 'verkehrswert'].includes(o.price_kind))
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'))
    .slice(0, MARKET.dates);
  const lease = cheap(open.filter((o) => o.price_kind === 'pacht_jahr'));
  return [
    `# Grundstücksmarkt bis ${euro(budget_eur)}`,
    `${offers.length} Angebote nach Entdoppelung. Ein niedriger Preis je m² ist nur ein Anlass zum Nachsehen: Zufahrt, Baurecht, Zustand und Verkaufsstand sind ungeprüft.`,
    '| Quelle | gelesen | Grundstücke | im Budget | davon eigene | Fehler |\n| --- | --- | --- | --- | --- | --- |\n' +
      Object.entries(stats)
        .map(
          ([name, s]) =>
            `| ${name} | ${s.read} | ${s.land} | ${s.in_budget} | ${s.unique} | ${s.errors} |`,
        )
        .join('\n'),
    '## Mit amtlichem Richtwert bis zu einem Höchstpreis vertretbar',
    passed.length ? table(passed, medians) : 'Keines.',
    ...sections,
    ...(soonest.length
      ? [
          '## Nächste Termine: Gebote und Versteigerungen (Preis ist nicht der Kaufpreis)',
          table(soonest, medians),
        ]
      : []),
    ...(lease.length ? ['## Pacht', table(lease, medians)] : []),
    ...(errors.length
      ? [
          '## Fehler (eine nicht gelesene Seite ist kein leerer Markt)',
          errors
            .slice(0, 30)
            .map((e) => `- ${e.source}: ${e.error}${e.url ? ` (${e.url})` : ''}`)
            .join('\n'),
        ]
      : []),
  ].join('\n\n');
}
