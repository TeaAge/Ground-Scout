// Yards, parking areas and garage plots in forced sales: bought with their own land, tidied up and
// let by the square metre or by the garage. The buyer keeps the land, whatever the tenants do.
import { TAX, clean } from './core.mjs';
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';
import { quantile } from './live-offers.mjs';

const round2 = (n) => Math.round(n * 100) / 100;

// Asking rents for open storage land in EUR per m² and month: 77 adverts from all over Germany,
// December 2026. The plan uses the cheapest tenth, since the lots lie in small towns.
export const YARD_RENT = { low: 0.38, quarter: 1, middle: 1.27, upper: 2, adverts: 77 };
// Hedges, slopes, distances and the way in earn nothing, and a small town fills no huge yard.
const LETTABLE_SHARE = 0.75;
const LETTABLE_MAX_M2 = 2000;

const YARD =
  /lagerplatz|lager- und abstellfl|abstellfläche|stellplatzfläche|parkplatz|gewerblich(?:es| genutztes) grundst|gewerbegrundst|betriebsfläche|containerplatz/i;
const GARAGE_PLOT = /garage\w* (?:bebaut|mit eigenem grund)|(?:grundstück|bebaut)[^.]{0,60}garage/i;
const NOT_YARD =
  /teileigentum|miteigentum|sondereigentum|wohnungseigentum|erbbau|tiefgarage|wohnung|wohnhaus|familienhaus|doppelhaus|reihenhaus|wohn-\/geschäftshaus|gaststätte(?!n?\b[^.]{0,20}parkplatz)|landwirtschaftlich|wald(?!e)|anteil/i;
const FAULTS = [
  [/altlast|schrottplatz|kontaminier|tankstelle|bergwerk/i, 'Altlastenverdacht.'],
  [/stellplatzbaulast|baulast[^.]{0,120}stellplätze/i, 'Stellplätze sind Nachbarn versprochen.'],
  [/notwegerecht|gefangene lage|insellage|zufahrt nur über fremd/i, 'Zufahrt nicht gesichert.'],
  [/außenbereich|im flächennutzungsplan[^.]{0,60}wald/i, 'Außenbereich: Nutzung kaum erlaubt.'],
  [/gemeinschaftsfläche|wegefläche|fahrweg/i, 'Fläche dient den Nachbarn als Weg.'],
];

export function parseYardLot(lot, appraisal = null) {
  const own = clean(`${lot.title}. ${lot.text || ''}`);
  const expert = appraisal
    ? [
        appraisal.condition,
        ...appraisal.defects.map((d) => d.note),
        ...appraisal.deductions.map((d) => d.note),
        ...appraisal.encumbrances,
      ]
        .filter(Boolean)
        .join('. ')
    : '';
  const all = `${own} ${expert}`;
  const kind = NOT_YARD.test(own)
    ? null
    : YARD.test(own)
      ? 'yard'
      : GARAGE_PLOT.test(own)
        ? 'garage'
        : null;
  const faults = FAULTS.filter(([re]) => re.test(all)).map(([, note]) => note);
  if (lot.blocked) faults.push('Bruchteil, Erbbaurecht oder schwerer Mangel.');
  return {
    ...lot,
    kind,
    land_m2: lot.land_m2 || appraisal?.land_area_m2 || null,
    land_value_eur_m2: appraisal?.land_value_eur_m2 ?? null,
    // A ruin on the lot has to go before anything can be let.
    ruin: /abriss|abbruch|baufällig|einsturz|marode|abgängig/i.test(all),
    faults,
  };
}

// Rent per m² and month from adverts that name a price and an area.
export function yardRents(cards) {
  const rents = cards.flatMap((c) => {
    const area = c.area_m2;
    if (!/lagerplatz|freifl|abstellfl|abstellplatz|außenfl/i.test(c.title || '')) return [];
    if (/halle|büro|keller|garage|suche|gesuch|verkauf|kaufen|scheune|wiese|garten/i.test(c.title))
      return [];
    if (!c.price_eur || !area || area < 150 || area > 6000) return [];
    // "1 €" beside 3,000 m² is the price per m², not for the whole yard.
    const rent = c.price_eur < 8 ? c.price_eur : c.price_eur / area;
    return rent >= 0.05 && rent <= 6 ? [{ ...c, eur_m2: round2(rent) }] : [];
  });
  const values = rents.map((r) => r.eur_m2);
  return {
    offers: rents.length,
    low: values.length ? round2(quantile(values, 0.1)) : null,
    quarter: values.length ? round2(quantile(values, 0.25)) : null,
    middle: values.length ? round2(quantile(values, 0.5)) : null,
    rents,
  };
}

export const yardRentYear = (land_m2, eur_m2 = YARD_RENT.low) =>
  Math.round(Math.min(land_m2 * LETTABLE_SHARE, LETTABLE_MAX_M2) * eur_m2 * 12);

const number = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value === undefined ? {} : { default: value }),
});
export const YARD_MODEL_SCHEMA = {
  type: 'object',
  required: ['price_eur', 'rent_eur_year', 'resale_eur'],
  properties: {
    price_eur: number(500, 500000),
    rent_eur_year: number(0, 200000),
    resale_eur: number(0, 1000000),
    state: { type: 'string', enum: Object.keys(TAX) },
    // Clearing, gravel, a gate, signs; a ruin costs extra.
    setup_eur: number(0, 200000, 3000),
    setup_hours: number(0, 1000, 60),
    costs_eur_year: number(0, 50000, 350),
    hours_year: number(0, 1000, 15),
    years: number(3, 30, 10),
    purchase_fee_pct: number(0, 10, 1.2),
    selling_cost_pct: number(0, 20, 3),
    hourly_rate_eur: number(0, 100, 25),
    income_tax_percent: number(0, 60, 35),
    budget_eur: number(1000, 500000, 25000),
  },
  additionalProperties: false,
};

const CASES = {
  base: { rent: 0.85, start: 0.5, setup: 1, sale: 1 },
  stress: { rent: 0.45, start: 1, setup: 1.5, sale: 0.8 },
  severe: { rent: 0.2, start: 2, setup: 1.5, sale: 0.6 },
};

function run(o, name) {
  const f = CASES[name];
  const fees = o.price_eur * ((TAX[o.state] ?? 0.065) + o.purchase_fee_pct / 100) + 200;
  const setup = o.setup_eur * f.setup;
  const capital = o.price_eur + fees + setup;
  const flows = (paid) => {
    const rate = paid ? o.hourly_rate_eur : 0;
    const list = [{ t: 0, amount: -(capital + o.setup_hours * rate) }];
    for (let year = 1; year <= o.years; year++) {
      const let_ = Math.max(0, Math.min(1, year - f.start));
      const surplus = o.rent_eur_year * f.rent * let_ - o.costs_eur_year;
      const tax = Math.max(0, (surplus * o.income_tax_percent) / 100);
      list.push({ t: year, amount: surplus - tax - o.hours_year * rate });
    }
    // Held for ten years or longer, the sale itself is free of income tax (§ 23 EStG).
    const sale = o.resale_eur * f.sale * (1 - o.selling_cost_pct / 100);
    const gain = Math.max(0, sale - o.price_eur - fees);
    list.at(-1).amount += sale - (o.years < 10 ? (gain * o.income_tax_percent) / 100 : 0);
    return list;
  };
  const cash = flows(false);
  const irr = (list) => {
    const r = calculateIRR(list);
    return r == null ? null : round2(r);
  };
  const yearly = o.rent_eur_year * f.rent - o.costs_eur_year;
  return {
    capital_eur: Math.round(capital),
    rent_eur_year: Math.round(o.rent_eur_year * f.rent),
    surplus_eur_year: Math.round(yearly),
    sale_eur: Math.round(o.resale_eur * f.sale),
    profit_after_tax_eur: Math.round(cash.reduce((s, x) => s + x.amount, 0)),
    irr_after_labour_pct: irr(flows(true)),
    irr_cash_pct: irr(cash),
  };
}

const cases = (o) => ({ base: run(o, 'base'), stress: run(o, 'stress'), severe: run(o, 'severe') });
const passes = ({ base, stress }) =>
  base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
  stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct;

// Full rent per year at which a price would meet the rule; null when even a high rent does not.
export function requiredRent(input) {
  const o = validate(YARD_MODEL_SCHEMA, input);
  const enough = (rent) => passes(cases({ ...o, rent_eur_year: rent }));
  let lo = 0;
  let hi = Math.max(2000, o.price_eur * 2);
  if (!enough(hi)) return null;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (enough(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi);
}

export function evaluateYard(input) {
  const o = validate(YARD_MODEL_SCHEMA, input);
  const at = (price) => cases({ ...o, price_eur: price });
  const fits = (x) => passes(x) && x.base.capital_eur <= o.budget_eur;
  const now = at(o.price_eur);
  let max = null;
  for (let p = Math.ceil((o.price_eur * 1.5) / 100) * 100; p >= 500; p -= 100)
    if (fits(at(p))) {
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
    model: 'court_yards',
    verdict: fits(now) ? 'PASS' : 'REJECT',
    reasons,
    ...now,
    max_purchase_price_eur: max,
    at_max_bid: max ? at(max) : null,
    assumptions: o,
  };
}
