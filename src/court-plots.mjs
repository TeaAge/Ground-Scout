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
  /erbbau|wohnhaus|familienhaus|doppelhaus|wohnung|teileigentum|wald(?!e)|forst|acker|garage|scheune|halle|landwirtschaft|grünland|wiesenfläche(?!\/brachland)|gemeinschaftsfläche|wegefläche|verkehrsfläche/i;
const FAULTS = [
  [/altlast|schrottplatz|kontaminier/i, 'Altlastenverdacht.'],
  [/rückübertragung|bauverpflichtung|wiederkaufsrecht/i, 'Rückkauf- oder Bauverpflichtung.'],
  [/stellplatzbaulast|stellplatzfläche/i, 'Fläche durch Baulast gebunden.'],
  [/notwegerecht|gefangene lage|nicht direkt an öffentliche/i, 'Erschließung nicht gesichert.'],
  [
    /(?<!vordere teil[^.]{0,90})nicht bebaubar|kein (?:wohn)?bauland|baulich nicht (?:mehr )?nutzbar|bebaubarkeit stark eingeschränkt|stark eingeschränkte[rn]? (?:neu)?bebaubarkeit|im außenbereich/i,
    'Bebaubarkeit fraglich.',
  ],
  [/rohbauland|bauerwartungsland/i, 'Noch kein baureifes Land.'],
];

export function parsePlotLot(lot, appraisal = null) {
  const own = clean(`${lot.title}. ${lot.text || ''}`);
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
  const faults = FAULTS.filter(([re]) => re.test(`${own} ${expert}`)).map(([, note]) => note);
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
  /suche|gesuch|gartengrund|gartenland|schrebergarten|freizeit|wald(?:stück|grund|fläche)|wiese|acker|erbbau|erbpacht|traumhaus|fertighaus|massivhaus|inkl(?:usive|\.)? haus|haus inkl|mit haus|town ?& ?country|reserviert|immobilieninteressenten|chance auf den immobilienkauf|verkehrswert|versteigerung/i;
export function plotPriceLevel(cards, lot, { maxKm = 18, exclude = [] } = {}) {
  const offers = [];
  for (const c of cards) {
    if (!c.price_eur || !c.latitude || exclude.includes(c.url)) continue;
    if (!(c.area_m2 >= 250 && c.area_m2 <= 2000)) continue;
    if (NO_COMPARISON.test(`${c.title} ${c.text}`)) continue;
    const perM2 = c.price_eur / c.area_m2;
    if (perM2 < 15 || perM2 > 900) continue;
    const km = distanceKm(lot, c);
    if (km > maxKm) continue;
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

const number = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value === undefined ? {} : { default: value }),
});
export const PLOT_MODEL_SCHEMA = {
  type: 'object',
  required: ['price_eur', 'resale_eur'],
  properties: {
    price_eur: number(1000, 500000),
    resale_eur: number(1000, 1000000),
    state: { type: 'string', maxLength: 5 },
    months_to_sale: number(1, 120, 15),
    preparation_eur: number(0, 100000, 1500),
    hours: number(0, 1500, 60),
    carrying_eur_year: number(0, 20000, 200),
    selling_cost_pct: number(0, 20, 1),
    hourly_rate_eur: number(0, 100, 25),
    income_tax_percent: number(0, 50, 35),
    budget_eur: number(1000, 500000, 50000),
  },
  additionalProperties: false,
};

const CASES = {
  base: { sale: 1, time: 1, preparation: 1 },
  stress: { sale: 0.8, time: 2, preparation: 1.5 },
  // The plot stays on the market for five years and goes for far less than the court thought.
  severe: { sale: 0.6, time: 4, preparation: 1.5 },
};
function run(o, name) {
  const f = CASES[name];
  const fees = o.price_eur * ((TAX[o.state] ?? 0.065) + 0.012) + 200;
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
