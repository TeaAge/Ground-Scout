// Building plots in forced sales: bought below the court value, cleared and prepared for building,
// then sold on. No tenant, no renovation, no owners' association.
import { TAX, clean } from './core.mjs';
import { validate } from './finance.mjs';
import { distanceKm } from './geography.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';
import { quantile } from './live-offers.mjs';

const round2 = (n) => Math.round(n * 100) / 100;
const PLOT = /unbebaut|baugrundst|bauplatz|bauland|baulücke|baureif/i;
const NOT_PLOT =
  /erbbau|wohnhaus|familienhaus|doppelhaus|wohnung|teileigentum|wald(?!e)|forst|acker|garage|gaststätte|scheune|halle|landwirtschaft|grünland|wiesenfläche(?!\/brachland)|gemeinschaftsfläche|wegefläche|verkehrsfläche/i;
const FAULTS = [
  [
    /lagerplatz|lagerfläche für|als lager/i,
    'Derzeit als Lagerplatz genutzt: Nutzer, Vertrag und Bodenzustand klären.',
  ],
  [/altlast|schrottplatz|kontaminier/i, 'Altlastenverdacht.'],
  [/rückübertragung|bauverpflichtung|wiederkaufsrecht/i, 'Rückkauf- oder Bauverpflichtung.'],
  [/stellplatzbaulast|stellplatzfläche/i, 'Fläche durch Baulast gebunden.'],
  [/notwegerecht|gefangene lage|nicht direkt an öffentliche/i, 'Erschließung nicht gesichert.'],
  [
    /(?<!vordere teil[^.]{0,90})nicht bebaubar|kein (?:wohn)?bauland|baulich nicht (?:mehr )?nutzbar|bebaubarkeit stark eingeschränkt|stark eingeschränkte[rn]? (?:neu)?bebaubarkeit|im außenbereich/i,
    'Bebaubarkeit fraglich.',
  ],
  [/rohbauland|bauerwartungsland/i, 'Noch kein baureifes Land.'],
  [
    /(?<!(?:nicht|kein|außerhalb|keinem)[^.]{0,40})überschwemmungsgebiet|jegliche[^.]{0,20}bebauung|bebauung[^.]{0,20}unzulässig/i,
    'Überschwemmungsgebiet oder Bauverbot (§ 78 WHG).',
  ],
];

// "Plot for a detached house" or "after demolition of the house" describe land, not a building.
const plotWords = (text) =>
  text
    .replace(/wohnungsbau(?:fläche|land)/gi, 'Wohnbaufläche')
    .replace(
      /\b(?:für|mit)\s+(?:(?:ein|eine|einem|einer|freistehende[sn]?)\s+)*(?:ein-?\s*(?:und|oder|\/)\s*zwei)?(?:ein|zwei|mehr)?(?:familien|wohn|doppel)(?:wohn)?h(?:aus|äuser)\w*(?=[^.]{0,30}\b(?:baureif|bebaubar))/gi,
      '',
    )
    .replace(/nach (?:dem )?ab(?:bruch|riss) (?:de[sr]|eines)[^.;,]{0,60}/gi, '');

export function parsePlotLot(lot, appraisal = null) {
  const own = plotWords(clean(`${lot.title}. ${lot.text || ''}`));
  const expert = appraisal
    ? [
        appraisal.condition,
        appraisal.permit,
        ...appraisal.defects.map((d) => d.note),
        ...appraisal.deductions.map((d) => d.note),
        ...appraisal.encumbrances,
      ]
        .filter(Boolean)
        .join('. ')
    : '';
  const faults = plotFaults(`${own} ${expert}`);
  if (lot.blocked) faults.push('Bruchteil, Erbbaurecht oder schwerer Mangel.');
  if (appraisal?.permit_problem) faults.push('Gutachten nennt ein Problem mit der Genehmigung.');
  return {
    ...lot,
    is_plot: PLOT.test(own) && !NOT_PLOT.test(own),
    land_m2: lot.land_m2 || appraisal?.land_area_m2 || null,
    land_value_eur_m2: appraisal?.land_value_eur_m2 ?? null,
    faults,
  };
}

const NO_COMPARISON =
  /suche|gesuch|gartengrund|gartenland|schrebergarten|freizeit|wald(?:stück|grund|fläche)|wiese|acker|erbbau|erbpacht|traumhaus|fertighaus|massivhaus|inkl(?:usive|\.)? haus|haus inkl|mit haus|town ?& ?country|reserviert|immobilieninteressenten|chance auf den immobilienkauf|verkehrswert|versteigerung|gewerbe|industrie|mehrfamilien|doppelhaushälften|bauträgerprojekt/i;
export const plotFaults = (text) => FAULTS.filter(([re]) => re.test(text)).map(([, note]) => note);

const NO_BUILDING_PLOT =
  /erholung|freizeit|garten|wochenend|camping|bauerwartung|rohbauland|außenbereich|nicht bebaubar|keine bebauung|keine baugenehmigung|landwirtschaft|pferd|weide|anteil|tausch|ferien(?:park|siedlung)|noch nicht erschlossen|potentielles bau|grünland|griechenland|kroatien|kaliningrad|russland|ungarn|bulgarien|rumänien|polen|spanien|italien|türkei|bosnien|serbien|schweden|paraguay/i;
// Said of the plot in the advert's full text.
export const notForBuilding = (text) => NO_BUILDING_PLOT.test(text);
// Advertised plots asking clearly less than their neighbours. Fixed price, no rival bidders, but
// a cheap plot usually has a reason: it has to be found before the notary.
export function cheapPlots(cards, { max_price_eur, maxKm = 12, share = 0.65 }) {
  return cards
    .filter(
      (c) =>
        c.latitude &&
        c.price_eur >= 8000 &&
        c.price_eur <= max_price_eur &&
        c.area_m2 >= 250 &&
        c.area_m2 <= 2500 &&
        c.price_eur / c.area_m2 >= 10 &&
        !NO_COMPARISON.test(`${c.title} ${c.text}`) &&
        !NO_BUILDING_PLOT.test(`${c.title} ${c.text}`),
    )
    .map((c) => ({ card: c, level: plotPriceLevel(cards, c, { maxKm, exclude: [c.url] }) }))
    .filter(({ card, level }) => {
      return level.offers >= 4 && card.price_eur / card.area_m2 <= level.q25 * share;
    });
}

export function plotPriceLevel(cards, lot, { maxKm = 18, exclude = [] } = {}) {
  const offers = [];
  // Twenty adverts from one estate are one voice, so each place counts at most three times.
  const voices = new Map();
  for (const c of cards) {
    if (!c.price_eur || !c.latitude || exclude.includes(c.url)) continue;
    if (!(c.area_m2 >= 250 && c.area_m2 <= 2000)) continue;
    if (NO_COMPARISON.test(`${c.title} ${c.text}`)) continue;
    const perM2 = c.price_eur / c.area_m2;
    // Elsewhere, more than four times the court value is another market.
    const court = lot.valuation_eur && lot.land_m2 ? lot.valuation_eur / lot.land_m2 : null;
    const sameTown = lot.postcode && String(c.location || '').startsWith(lot.postcode);
    if (perM2 < 15 || perM2 > 900) continue;
    if (!sameTown && court && perM2 > court * 4) continue;
    const km = distanceKm(lot, c);
    if (km > maxKm) continue;
    const place = `${String(c.location).slice(0, 5)}:${Math.round(perM2 / 25)}`;
    voices.set(place, (voices.get(place) || 0) + 1);
    if (voices.get(place) > 3) continue;
    offers.push({
      eur_m2: Math.round(perM2),
      area_m2: c.area_m2,
      price_eur: c.price_eur,
      km,
      title: c.title,
      location: c.location,
      url: c.url,
    });
  }
  offers.sort((a, b) => a.km - b.km);
  // The nearest evidence decides: the same postcode, then 8 km, then the whole circle.
  const same = offers.filter((x) => x.location?.startsWith(lot.postcode));
  const near = offers.filter((x) => x.km <= 8);
  const [used, scope] =
    same.length >= 3
      ? [same, 'gleiche Postleitzahl']
      : near.length >= 5
        ? [near, 'im Umkreis von 8 km']
        : [offers, `im Umkreis von ${maxKm} km`];
  const values = used.map((x) => x.eur_m2);
  return {
    offers: used.length,
    scope,
    q25: values.length ? round2(quantile(values, 0.25)) : null,
    median: values.length ? round2(quantile(values, 0.5)) : null,
    // Village markets are thin; three plots still say more than none.
    reliable: used.length >= 3,
    comparables: used.slice(0, 8),
  };
}

// Lower Saxony answers with the zone's official land value at a point; other states are left to
// the appraisal. Returns null when there is no building land there.
export async function officialLandValue(lot, fetcher) {
  if (lot.state !== 'ni' || lot.latitude == null) return null;
  const d = 0.0004;
  const { longitude: x, latitude: y } = lot;
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.1.1',
    REQUEST: 'GetFeatureInfo',
    SRS: 'EPSG:4326',
    BBOX: [x - d, y - d, x + d, y + d].map((n) => n.toFixed(6)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    X: '50',
    Y: '50',
    LAYERS: 'Bauland',
    QUERY_LAYERS: 'Bauland',
    STYLES: '',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/html',
    FEATURE_COUNT: '5',
  });
  const { text } = await fetcher(
    `https://opendata.lgln.niedersachsen.de/doorman/noauth/boris_wms?${query}`,
  );
  const plain = String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');
  const pick = (name) => new RegExp(`(?:^|\\s)${name} (\\S+)`).exec(plain)?.[1] ?? null;
  const value = Number(pick('bodenrichtwert'));
  return value > 0 ? { eur_m2: value, date: pick('stichtag'), use: pick('art') } : null;
}

const number = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value === undefined ? {} : { default: value }),
});
// Defaults follow a sceptical review of an earlier find: village plots sell slowly, so the plan
// takes two and a half years and the bad case five.
export const PLOT_MODEL_SCHEMA = {
  type: 'object',
  required: ['price_eur', 'resale_eur'],
  properties: {
    price_eur: number(1000, 500000),
    resale_eur: number(1000, 1000000),
    state: { type: 'string', enum: Object.keys(TAX) },
    months_to_sale: number(1, 120, 30),
    preparation_eur: number(0, 100000, 3000),
    hours: number(0, 1500, 60),
    // Court and land register; a private sale needs a notary as well.
    purchase_fee_pct: number(0, 10, 1.2),
    carrying_eur_year: number(0, 20000, 200),
    selling_cost_pct: number(0, 20, 3),
    hourly_rate_eur: number(0, 100, 25),
    income_tax_percent: number(0, 50, 35),
    budget_eur: number(1000, 500000, 50000),
  },
  additionalProperties: false,
};

const CASES = {
  base: { sale: 1, time: 1, preparation: 1 },
  stress: { sale: 0.8, time: 2, preparation: 1.5 },
  severe: { sale: 0.6, time: 2, preparation: 1.5 },
};
function run(o, name) {
  const f = CASES[name];
  const fees = o.price_eur * ((TAX[o.state] ?? 0.065) + o.purchase_fee_pct / 100) + 200;
  const preparation = o.preparation_eur * f.preparation;
  const labour = o.hours * o.hourly_rate_eur;
  const years = (o.months_to_sale / 12) * f.time;
  const carrying = o.carrying_eur_year * years;
  const sale = o.resale_eur * f.sale * (1 - o.selling_cost_pct / 100);
  const capital = o.price_eur + fees + preparation;
  // Sold within ten years, the gain is taxed as income (§ 23 EStG).
  const gain = sale - capital - carrying;
  const tax = Math.max(0, (gain * o.income_tax_percent) / 100);
  const back = sale - carrying - tax;
  const irr = (start) => {
    const r = calculateIRR([
      { t: 0, amount: -start },
      { t: years, amount: back },
    ]);
    return r == null ? null : round2(r);
  };
  return {
    capital_eur: Math.round(capital),
    sale_eur: Math.round(sale),
    months: Math.round(years * 12),
    profit_after_tax_eur: Math.round(gain - tax),
    eur_per_own_hour: o.hours ? round2((gain - tax) / o.hours) : null,
    irr_after_labour_pct: irr(capital + labour),
    irr_cash_pct: irr(capital),
  };
}

// A building permit lapses after three years without a start of work (some states: four).
export function permitNote(permit, now) {
  if (!permit || !/bauschein|baugenehmigung|erteilt/i.test(permit)) return null;
  const m = /(\d{2})\.(\d{2})\.(20\d{2})/.exec(permit);
  if (!m) return null;
  const end = Date.UTC(Number(m[3]) + 3, Number(m[2]) - 1, Number(m[1]));
  return end < now
    ? `Die Genehmigung vom ${m[0]} ist ohne Verlängerung voraussichtlich erloschen.`
    : null;
}

export function evaluatePlot(input) {
  const o = validate(PLOT_MODEL_SCHEMA, input);
  const at = (price) => {
    const x = { ...o, price_eur: price };
    return { base: run(x, 'base'), stress: run(x, 'stress'), severe: run(x, 'severe') };
  };
  const passes = ({ base, stress }) =>
    base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
    stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
    base.capital_eur <= o.budget_eur;
  const now = at(o.price_eur);
  let max = null;
  for (let p = Math.floor((o.resale_eur * 1.1) / 100) * 100; p >= 1000; p -= 100)
    if (passes(at(p))) {
      max = p;
      break;
    }
  const reasons = [];
  if (now.base.capital_eur > o.budget_eur)
    reasons.push(`Kapitalbedarf ${now.base.capital_eur} € über Budget.`);
  if (!(now.base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct))
    reasons.push(`Basis-IRR ${now.base.irr_after_labour_pct} % unter 9 %.`);
  if (!(now.stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct))
    reasons.push(`Stress-IRR ${now.stress.irr_after_labour_pct} % unter 2 %.`);
  return {
    model: 'court_plots',
    verdict: passes(now) ? 'PASS' : 'REJECT',
    reasons,
    ...now,
    max_purchase_price_eur: max,
    at_max_bid: max ? at(max) : null,
    // Price at which the owner gets the money back after costs, without pay for the work.
    break_even_sale_eur: max
      ? Math.round(
          (at(max).base.capital_eur + o.carrying_eur_year) / (1 - o.selling_cost_pct / 100),
        )
      : null,
    assumptions: o,
  };
}
