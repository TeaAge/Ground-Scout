// Repeated dates where the value limits are gone: land, garages and yards without a dwelling,
// whatever the court's valuation. Everything here follows from stored facts, without requests.
import { COURT_FEES_MIN_EUR, evaluateLand, neededValue } from './auction-land.mjs';
import { saysBuildable } from './auction-parcels.mjs';
import { documentBlocks, documentWarnings } from './court-documents.mjs';
import { TAX } from './core.mjs';
import { evaluatePlot, PLOT_MODEL_SCHEMA } from './court-plots.mjs';
import { PLOT_FINDER } from './plot-finder.mjs';
import { farmPlaceValue, buildingPlaceValue } from './land-values.mjs';
import { reviewLine } from './lot-reviews.mjs';
import { landLevel } from './market-compare.mjs';
import { isLapsedLot } from './market-sources.mjs';

export const LAPSED_HEAD = 'Wiederholter Termin ohne Wertgrenzen';
export const LAPSED_WARNING =
  'Auch ohne Wertgrenzen kann der Gläubiger einstellen lassen und das Gericht einen Zuschlag zu einem Schleuderpreis versagen; andere Bieter treiben den Preis.';

const euro = (n) => `${Math.round(n).toLocaleString('de-DE', { useGrouping: 'always' })} €`;
const num = (n) => n.toLocaleString('de-DE');
const safe = (s) =>
  String(s ?? '')
    .replace(/[|[\]\r\n]+/g, ' ')
    .trim();

const stateOf = (o) => (o.state in TAX ? o.state : 'nw');
const isBuilding = (o, use) => use === 'bau' && o.kind !== 'garage';
// The land model knows no plot below 100 m².
const sized = (area) => Math.max(100, area ?? 0);

// The highest bid whose total cost stays within the budget, however much the lot is worth.
export function budgetBid(o, budget_eur, use) {
  const state = stateOf(o);
  if (isBuilding(o, use))
    return evaluatePlot({
      price_eur: 1000,
      resale_eur: budget_eur * 5,
      state,
      purchase_fee_pct: 2,
      income_tax_percent: 35,
      budget_eur,
    }).max_purchase_price_eur;
  const area = sized(o.area_m2);
  return evaluateLand({
    price_eur: 500,
    area_m2: area,
    value_eur_m2: Math.min(1000, (budget_eur * 5) / area),
    state,
    budget_eur,
    premium_pct: 0,
    fees_min_eur: COURT_FEES_MIN_EUR,
  }).max_purchase_price_eur;
}

// The land value per square metre from which this bid meets the rule.
export function neededAt(o, bid, budget_eur, use) {
  if (!(o.area_m2 >= 100) || !(bid >= 1000)) return null;
  const state = stateOf(o);
  if (!isBuilding(o, use))
    return neededValue(
      {
        price_eur: Math.min(500000, bid),
        area_m2: o.area_m2,
        state,
        budget_eur,
        premium_pct: 0,
        fees_min_eur: COURT_FEES_MIN_EUR,
      },
      // Gardens and small plots need far more than farmland.
      { up_to_cent: 100_000 },
    );
  const pays = (cent) =>
    evaluatePlot({
      price_eur: bid,
      // The plot model knows no resale above this.
      resale_eur: Math.min(
        PLOT_MODEL_SCHEMA.properties.resale_eur.maximum,
        Math.max(1000, Math.round((cent / 100) * o.area_m2 * PLOT_FINDER.resale_share)),
      ),
      state,
      purchase_fee_pct: 2,
      income_tax_percent: 35,
      budget_eur,
    }).max_purchase_price_eur >= bid;
  let [low, high] = [1, 200_000];
  if (!pays(high)) return null;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (pays(middle)) high = middle;
    else low = middle + 1;
  }
  return high / 100;
}

// The highest bid that meets the rule if the land sells for what the court says it is worth.
export function bidAtValuation(o, budget_eur, use) {
  if (!(o.area_m2 >= 100) || !(o.price_eur >= 1000) || documentBlocks(o)) return null;
  const state = stateOf(o);
  const max = isBuilding(o, use)
    ? evaluatePlot({
        price_eur: 1000,
        resale_eur: Math.min(
          PLOT_MODEL_SCHEMA.properties.resale_eur.maximum,
          Math.max(1000, Math.round(o.price_eur * PLOT_FINDER.resale_share)),
        ),
        state,
        purchase_fee_pct: 2,
        income_tax_percent: 35,
        budget_eur,
      }).max_purchase_price_eur
    : evaluateLand({
        price_eur: 500,
        area_m2: o.area_m2,
        value_eur_m2: Math.min(1000, Math.max(0.05, o.price_eur / o.area_m2)),
        state,
        budget_eur,
        premium_pct: 0,
        fees_min_eur: COURT_FEES_MIN_EUR,
      }).max_purchase_price_eur;
  return max ? Math.floor(max / 100) * 100 : null;
}

// A rough value of the district or village, for orientation only.
export function roughValue(o, use) {
  const said = (value, name) => value && `${name} ${num(value)} €/m²`;
  if (use === 'bau') {
    const place = buildingPlaceValue(o);
    return said(place?.eur_m2, 'Ortswert Bauland') ?? null;
  }
  if (o.local_value) return said(o.local_value.eur_m2, 'Ackerwert im Ortsgebiet');
  const kind = use === 'wald' ? 'wald' : use === 'acker' && o.kind !== 'gruen' ? 'acker' : 'gruen';
  const own = farmPlaceValue(o, kind);
  if (own) return said(own.eur_m2, own.name);
  const level = landLevel(o.state, kind, o.district);
  if (!level) return null;
  const what = { acker: 'Ackerwert', gruen: 'Grünlandwert', wald: 'Waldwert' }[kind];
  return said(level.eur_m2, `${level.ags ? 'Kreis-/Bezirks-' : 'Landesmittel '}${what}`);
}

// Without a checked parcel, building land only where the advert says one may build.
export const useOf = (o) =>
  o.parcel_check?.use ??
  { acker: 'acker', gruen: 'gruen', wald: 'wald', garten: 'garten', landforst: 'acker' }[o.kind] ??
  (saysBuildable(o) ? 'bau' : 'acker');

// A court lot valued above the budget still counts where the smallest bid of a first date, 5/10 of
// its value, fits the budget with all costs.
export const halfFits = (o, budget_eur) => budgetBid(o, budget_eur, useOf(o)) >= o.price_eur / 2;

export function lapsedHints(o) {
  const court = o.court;
  const said = `${o.title} ${o.text ?? ''} ${o.note ?? ''}`;
  const has = (flag, pattern) => court?.site?.includes(flag) || pattern.test(said);
  return [
    court?.partition && 'Teilungsversteigerung.',
    (court?.warnings?.some((w) => /Anteil/.test(w)) || /Anteil|Bruchteil/.test(o.note ?? '')) &&
      'Womöglich nur ein Anteil.',
    has('abriss', /baufällig|abriss|abbruch|einsturz/i) && 'Baufällig oder Abriss.',
    has('insel', /insellage|gefangenes? (?:grundstück|flurstück)/i) && 'Insellage.',
    has('lasten', /(?<!keine )bestehen ?bleibende[nr]? (?:recht|belastung)/i) &&
      'Belastungen bleiben bestehen.',
    /§ 85a ZVG versagt/.test(o.note ?? '') && 'Früherer Termin: Zuschlag nach § 85a ZVG versagt.',
    ...(court?.ko ?? []),
    court?.unbuildable && 'Laut Gericht nicht bebaubar.',
    court?.rights?.length && `Grundbuch/Rechte genannt: ${court.rights.join(', ')}.`,
    !court && 'Gerichtstext nicht gelesen.',
    o.parcel_check && !o.parcel_check.parcels.length && o.parcel_check.reasons[0],
    ...documentWarnings(o.court_document),
  ].filter(Boolean);
}

const BACK = /^(?:Womöglich nur ein Anteil|Baufällig|Insellage)/;

export function lapsedRows({
  budget_eur,
  offers = [],
  court_above = [],
  court_lapsed,
  court_parking = [],
}) {
  const current = new Map([...court_above, ...offers].map((o) => [o.url, o]));
  const listed = court_lapsed ?? [...current.values()].filter(isLapsedLot);
  const parking = new Map(court_parking.map((r) => [r.url, r]));
  return listed
    .map((entry) => {
      const o = offers.find((x) => x.url === entry.url) ?? entry;
      const use = useOf(o);
      const bid = budgetBid(o, budget_eur, use);
      const garage = o.kind === 'garage';
      const lot = parking.get(o.url);
      const max = garage
        ? lot?.verdict === 'nur bis Höchstgebot'
          ? lot.max_bid_eur
          : null
        : ['nur bis Höchstgebot', 'knapp'].includes(o.status)
          ? (o.parcel_check?.max_bid_eur ?? null)
          : null;
      const needed =
        max || garage ? null : neededAt(o, Math.min(bid ?? 0, o.price_eur), budget_eur, use);
      const rough = max || garage || !o.area_m2 ? null : roughValue(o, use);
      const value = o.parcel_check?.value_eur_m2;
      const at_valuation = garage ? null : bidAtValuation(o, budget_eur, use);
      const verdict = max
        ? `bis ${euro(max)}${o.status === 'knapp' ? ' (knapp)' : ''}`
        : garage
          ? lot?.verdict === 'abgelehnt'
            ? `abgelehnt: ${lot.notes[0]}`
            : `kein Höchstgebot: ${lot?.notes[0] ?? 'Miete fehlt.'}`
          : [
              o.status === 'abgelehnt' && 'abgelehnt',
              needed
                ? `nötig ab ${num(needed)} €/m²`
                : o.area_m2
                  ? 'kein tragender Bodenwert'
                  : 'Fläche fehlt',
              value && `Richtwert am Flurstück ${num(value)} €/m²`,
              rough && `Orientierung: ${rough}`,
            ]
              .filter(Boolean)
              .join('; ');
      return {
        url: o.url,
        location: o.location,
        kind: String(o.title).split(':')[0],
        area_m2: o.area_m2 ?? null,
        valuation_eur: o.price_eur,
        budget_share_pct: bid ? Math.round((bid / o.price_eur) * 100) : null,
        max_bid_eur: max,
        at_valuation_eur: at_valuation,
        needed_eur_m2: needed,
        verdict,
        deadline: o.deadline ?? null,
        hints: [...(o.review ? [reviewLine(o)] : []), ...(o.point_notes ?? []), ...lapsedHints(o)],
      };
    })
    .sort(
      (a, b) =>
        a.hints.some((h) => BACK.test(h)) - b.hints.some((h) => BACK.test(h)) ||
        (b.budget_share_pct ?? 0) - (a.budget_share_pct ?? 0),
    );
}

export function lapsedSection(found) {
  const rows = lapsedRows(found);
  if (!rows.length) return [];
  return [
    `## ${LAPSED_HEAD}`,
    `${LAPSED_WARNING} Budgetgebot: höchstes Gebot, das samt Nebenkosten ins Budget passt. Nötiger Bodenwert: gerechnet beim kleineren Wert aus Budgetgebot und Verkehrswert, Orientierungswerte sind kein Beleg. „Falls der Gerichtswert stimmt“: höchstes Gebot, das die Regel erfüllt, wenn sich das Land zum Verkehrswert verkaufen lässt; Gutachten liegen oft darüber.`,
    [
      '| Ort | Art | m² | Verkehrswert | je m² | Budgetgebot in % | Falls der Gerichtswert stimmt | Höchstgebot oder nötiger Wert | Termin | Link | Hinweise |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows.map(
        (r) =>
          `| ${safe(r.location)} | ${safe(r.kind).slice(0, 60)} | ${r.area_m2 ? num(r.area_m2) : '–'} | ${euro(r.valuation_eur)} | ${r.area_m2 ? `${num(Math.round((r.valuation_eur / r.area_m2) * 100) / 100)} €` : '–'} | ${r.budget_share_pct ?? '–'} % | ${r.at_valuation_eur ? `bis ${euro(r.at_valuation_eur)}` : '–'} | ${safe(r.verdict)} | ${r.deadline ?? '–'} | [ansehen](${r.url}) | ${safe(r.hints.join(' '))} |`,
      ),
    ].join('\n'),
  ];
}
