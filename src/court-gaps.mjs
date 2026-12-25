// Forced sales of land worth less in court than its soil: which fault costs the value, can the buyer
// cure it, and where have earlier failed dates lifted the lowest bid?
import { appraisalsFor, caseKey } from './appraisals.mjs';
import { bidOutlook, courtLots, parseCourtLot } from './court-flats.mjs';
import { evaluatePlot } from './court-plots.mjs';
import { fetchPublic } from './network.mjs';
import { toUTM } from './cadastre.mjs';
import { buildingValue, publishedValue } from './plot-finder.mjs';

export const COURT_GAPS = {
  // Asking and official values are not what a village plot brings.
  resale_share: 0.8,
  // Where nobody bid half the value, the market has already answered the expert.
  lapsed_share: 0.6,
  preparation_eur: 3000,
  // From here on the soil under a burden is worth a closer look by hand.
  burden_gap: 3,
  min_value_eur: 1000,
  max_value_share: 2,
  max_value_share_lapsed: 4,
};

const NOT_WANTED =
  /wohnung|familienhaus|doppelhaus|reihenhaus|wohnhaus|wohn-|bungalow|hotel|teileigentum|sondereigentum|tiefgarage|erbbau|herrenhaus|weingarten|landwirtschaft|forst|wald(?!e)|acker|grünland|miteigentumsanteil|gemeinschaftsfläche|verkehrsfläche/i;
const SHARED =
  /teileigentum|sondereigentum|miteigentumsanteil|bruchteil|\bWEG\b|raumeigentum|gemeinschaftseigentum/i;

// What pulls the value down. "cure" says who can remove it: the buyer by work, an authority or a
// neighbour by a signature, or nobody.
const CAUSES = [
  [/abbruch|abriss|rückbau|freilegung|entsorgung|räumung/i, 'work', 'Abbruch oder Räumung'],
  [/baulast|stellplatz/i, 'consent', 'Baulast'],
  [/fensterrecht|wegerecht|geh- und|fahr(?:t)?recht|vormerkung/i, 'consent', 'Recht eines anderen'],
  [/leitung|kanal|sammler/i, 'fixed', 'Leitung im Boden'],
  [/hang|topograf|gefälle|gründung|zuschnitt/i, 'fixed', 'Hang oder Zuschnitt'],
  [/gefangen|zufahrt fehlt|insellage/i, 'fixed', 'keine Zufahrt'],
  [
    /außenbereich|kein(?:e)? (?:wohn)?bauland|nicht bebaubar|forstwirtschaftliche (?:teil)?fläche|waldfläche/i,
    'fixed',
    'kein Bauland',
  ],
  [/altlast|kontamin/i, 'fixed', 'Altlast'],
];
export const causesOf = (text) =>
  CAUSES.filter(([re]) => re.test(text)).map(([, cure, name]) => ({ cure, name }));

export function wantedLot(x, { budget_eur, soon }) {
  const share = x.limits_lapsed ? COURT_GAPS.max_value_share_lapsed : COURT_GAPS.max_value_share;
  return (
    !x.is_flat &&
    !x.blocked &&
    !NOT_WANTED.test(x.title) &&
    !SHARED.test(x.text) &&
    x.valuation_eur >= COURT_GAPS.min_value_eur &&
    x.valuation_eur <= budget_eur * share &&
    x.land_m2 >= 150 &&
    x.land_m2 <= 6000 &&
    x.auction_date >= soon
  );
}

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;

export function judgeGap(lot, { budget_eur = 30000, income_tax_percent = 35 } = {}) {
  const a = lot.appraisal;
  const perM2 = lot.land_value_eur_m2;
  const land = perM2 ? perM2 * lot.land_m2 : null;
  const gap = land ? Math.round((land / lot.valuation_eur) * 10) / 10 : null;
  const deductions = a?.deductions ?? [];
  const notes = [
    lot.title,
    lot.text,
    a?.condition,
    ...deductions.map((d) => d.note),
    ...(a?.defects ?? []).map((d) => d.note),
    ...(a?.encumbrances ?? []).map((e) => (typeof e === 'string' ? e : JSON.stringify(e))),
  ]
    .filter(Boolean)
    .join('. ');
  const causes = causesOf(notes);
  const cured = (d, cure) => causesOf(d.note).some((c) => c.cure === cure);
  // Work is planned at the expert's price; doing it oneself only makes it better.
  const works = deductions
    .filter((d) => cured(d, 'work') && !cured(d, 'consent') && !cured(d, 'fixed'))
    .reduce((s, d) => s + d.eur, 0);
  const lasting = deductions
    .filter((d) => cured(d, 'fixed') || cured(d, 'consent'))
    .reduce((s, d) => s + d.eur, 0);
  const share = lot.limits_lapsed ? COURT_GAPS.lapsed_share : COURT_GAPS.resale_share;
  // Never more than the court value plus the work that was deducted from it.
  const resale = Math.min(land ? land - lasting : Infinity, lot.valuation_eur + works) * share;
  const reasons = [];
  if (gap)
    reasons.push(
      `Boden laut Richtwert ${euro(land)} (${perM2} €/m²), Gericht ${euro(lot.valuation_eur)}.`,
    );
  if (causes.length)
    reasons.push(`Genannt: ${[...new Set(causes.map((c) => c.name))].join(', ')}.`);
  for (const d of deductions.slice(0, 5)) reasons.push(`Abzug ${euro(d.eur)}: ${d.note}`);
  const base = { gap, causes, reasons, land_eur: land && Math.round(land) };
  const burden = causes.some((c) => c.cure === 'consent');
  if (causes.some((c) => c.name === 'kein Bauland'))
    return { ...base, verdict: 'REJECT', max_price_eur: null };
  if (!(resale >= 1000)) return { ...base, verdict: 'REJECT', max_price_eur: null };
  const model = evaluatePlot({
    price_eur: lot.valuation_eur,
    resale_eur: Math.round(resale),
    ...(lot.state && lot.state !== 'unknown' ? { state: lot.state } : {}),
    preparation_eur: Math.min(100000, COURT_GAPS.preparation_eur + works),
    income_tax_percent,
    budget_eur,
  });
  const max = model.max_purchase_price_eur;
  const outlook = bidOutlook(lot, max);
  reasons.push(
    `Geplanter Verkauf ${euro(resale)}${works ? `, Abbruch und Räumung ${euro(works)} wie im Gutachten` : ''}.`,
    outlook.note,
  );
  const verdict = outlook.realistic
    ? 'BID_LIMIT'
    : burden && gap >= COURT_GAPS.burden_gap && lot.valuation_eur <= budget_eur
      ? 'BURDEN'
      : lot.limits_lapsed && max
        ? 'LONG_SHOT'
        : 'REJECT';
  if (verdict === 'BURDEN')
    reasons.push(
      'Eine Last drückt den Wert. Klären: Wem nützt sie, wird sie noch gebraucht, was kostet der Ersatz, wann muss die Behörde sie löschen? Der volle Bodenwert ist nur eine Chance, kein Plan.',
    );
  return { ...base, verdict, max_price_eur: max, bid_pct: outlook.pct, model };
}

// The public page allows few points a day; four states answer single points themselves.
const OFFICIAL = { th: 32, sn: 33, br: 33, mv: 33 };
export function valueAt({ state, latitude, longitude }, fetcher) {
  const point = { lat: latitude, lon: longitude };
  return OFFICIAL[state]
    ? buildingValue(state, toUTM(point, OFFICIAL[state]), fetcher)
    : publishedValue(point, fetcher);
}

export async function findGaps({
  budget_eur = 30000,
  now = Date.now(),
  fetcher = fetchPublic,
  pauseMs = 250,
  seen = [],
} = {}) {
  const feed = await courtLots({ fetcher, pauseMs });
  const soon = new Date(now + 7 * 86400000).toISOString().slice(0, 10);
  // Some cases come twice: once from the portal, once from the court's own page.
  const cases = new Map();
  for (const x of feed.items.map(parseCourtLot)) {
    if (!wantedLot(x, { budget_eur, soon })) continue;
    const key = `${x.postcode}:${caseKey(x.case_number) ?? x.id}`;
    if (!cases.has(key) || x.limits_lapsed) cases.set(key, x);
  }
  const lots = [...cases.values()];
  const expert = await appraisalsFor(lots, { fetcher, workers: 4, pauseMs });
  const errors = [...feed.errors, ...expert.errors];
  const candidates = [];
  for (const x of lots) {
    x.appraisal = expert.found.get(x.id) ?? null;
    // A garage in a shared yard names the land of the whole yard, not its own.
    const expertSays = [
      x.appraisal?.condition,
      ...(x.appraisal?.deductions ?? []).map((d) => d.note),
    ];
    if (x.appraisal?.cancelled || SHARED.test(expertSays.join('. '))) continue;
    x.land_value_eur_m2 = x.appraisal?.land_value_eur_m2 ?? null;
    // The court gives a street, so the official zone at that point is the lot's own.
    if (!x.land_value_eur_m2 && x.address && x.latitude) {
      try {
        x.land_value_eur_m2 = (await valueAt(x, fetcher))?.eur_m2 ?? null;
      } catch (e) {
        errors.push({ url: x.url, error: `Bodenrichtwert: ${String(e.message || e)}` });
      }
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
    const mark = `${x.id}:${x.auction_date}:${x.limits_lapsed ? 'frei' : 'erst'}`;
    candidates.push({ lot: x, mark, is_new: !seen.includes(mark), ...judgeGap(x, { budget_eur }) });
  }
  const rank = { BID_LIMIT: 0, BURDEN: 1, LONG_SHOT: 2, REJECT: 3 };
  candidates.sort(
    (a, b) => rank[a.verdict] - rank[b.verdict] || (b.bid_pct ?? 0) - (a.bid_pct ?? 0),
  );
  return { read: feed.items.length, candidates, errors };
}

const NAMES = {
  BID_LIMIT: 'nur bis Höchstgebot',
  BURDEN: 'Last von Hand klären',
  LONG_SHOT: 'niedriges Gebot, kleine Chance',
  REJECT: 'abgelehnt',
};

export function gapsMarkdown({ read, candidates, errors }) {
  const cell = (s) => String(s ?? '–').replace(/[|\n]/g, ' ');
  const good = candidates.filter((c) => c.verdict !== 'REJECT');
  const row = (c) =>
    `| ${c.is_new ? 'NEU, ' : ''}${NAMES[c.verdict]} | [${cell(c.lot.title)}](${c.lot.url}) | ${cell(`${c.lot.address ? `${c.lot.address}, ` : ''}${c.lot.location}`)} | ${c.lot.auction_date} | ${euro(c.lot.valuation_eur)}${c.lot.limits_lapsed ? ' (ohne Mindestgebot)' : ''} | ${c.land_eur ? euro(c.land_eur) : '–'} | ${c.max_price_eur ? euro(c.max_price_eur) : '–'} |`;
  const head = [
    '| Urteil | Los | Ort | Termin | Gerichtswert | Bodenwert | Höchstgebot |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  return [
    '# Gerichtslose: Boden mehr wert als der Gerichtswert',
    '',
    `${read} Lose gelesen, ${candidates.length} Grundstücke ohne Wohnhaus geprüft, ${good.length} zum Nachsehen.`,
    '',
    ...(good.length ? [...head, ...good.map(row)] : ['Heute nichts Passendes.']),
    '',
    ...good.flatMap((c) => [
      `## ${cell(c.lot.title)}, ${cell(c.lot.location)}`,
      '',
      `${c.lot.court}, ${c.lot.case_number}, ${Math.round(c.lot.land_m2)} m². ${c.lot.appraisal ? `[Gutachtenauszug](${c.lot.appraisal.url})` : 'Kein Gutachtenauszug gefunden.'}`,
      '',
      ...c.reasons.map((r) => `- ${r}`),
      ...(c.model?.at_max_bid
        ? [
            `- Zum Höchstgebot nach Steuern: Plan ${euro(c.model.at_max_bid.base.profit_after_tax_eur)}, schlecht ${euro(c.model.at_max_bid.stress.profit_after_tax_eur)}, hart ${euro(c.model.at_max_bid.severe.profit_after_tax_eur)}.`,
          ]
        : []),
      '',
    ]),
    'Vor jedem Gebot: Gutachten im Browser lesen, Baulastenverzeichnis und Bauamt fragen, Grundstück ansehen. Sicherheitsleistung sind 10 % des Gerichtswerts.',
    '',
    ...(errors.length
      ? ['## Nicht lesbar', '', ...errors.map((e) => `- ${e.url}: ${e.error}`), '']
      : []),
  ].join('\n');
}
