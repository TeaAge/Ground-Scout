// Pick-your-own garden: buy a small field near a town, prepare it in spring, let it in small plots
// for the season. The tenants weed, water and harvest. The land stays with the buyer.
import { TAX, clean } from './core.mjs';
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';

const round2 = (n) => Math.round(n * 100) / 100;

// What such gardens cost and earn, from people who run them.
export const HARVEST_EVIDENCE = {
  guide: 'https://www.fibl.org/fileadmin/documents/shop/1848-selbsternte.pdf',
  farm: 'https://www.praxis-agrar.de/fileadmin/Medien/01_Pflanze/02_Gartenbau/Web-Seminare__Begleitmaterial/Selbsterntegaerten_Katharina_Mittelstrass_Final.pdf',
  // Federal guide: 45 plots need 360 hours and earn 11 EUR an hour on 19,160 EUR (p. 80 to 93).
  handbook: 'https://www.ble-medienservice.de/7661-1-leitfaden-selbsterntegaerten-so-geht-es.html',
  // Season prices per m² of plot in Germany, December 2025 (guide).
  price_m2: { low: 3, middle: 4.1, high: 5.2 },
  // State farm near Kassel, 2022: 78 plots of 80 m², 192 hours, own machines and routine.
  farm_2022: { plots: 78, plot_m2: 80, income: 18720, variable: 4174, fixed: 371, hours: 192 },
};
// Paths, a turning strip and a place for tools and water earn nothing.
const PLOT_SHARE = 0.65;
export const PLOT_M2 = 45;
// The guide calls 20 to 40 plots workable by hand; beyond that a planting machine is needed. The
// rest of a larger field stays farmland.
export const MAX_PLOTS = 40;

const number = (minimum, maximum, value) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value === undefined ? {} : { default: value }),
});
export const HARVEST_SCHEMA = {
  type: 'object',
  required: ['price_eur', 'area_m2'],
  properties: {
    price_eur: number(500, 100000),
    area_m2: number(300, 50000),
    state: { type: 'string', enum: Object.keys(TAX) },
    // Below the guide's middle: the state farm near Kassel asks 150 EUR for 40 m² and 260 EUR for
    // 80 m² in 2027.
    season_price_m2: number(1, 15, 3.75),
    // Seedlings, seed and fertiliser: 0.67 EUR per m² in 2022, with four years of inflation.
    variable_m2: number(0, 5, 0.8),
    // Contractor, water and hydrant, liability, trade association, adverts, trips, replacements.
    fixed_eur_year: number(0, 20000, 1700),
    // About 300 m of fence with gate, tank, tools, shed.
    setup_eur: number(0, 100000, 4500),
    // Close to the federal guide; far more than the experienced farm above.
    hours_fixed: number(0, 2000, 140),
    hours_per_plot: number(0, 50, 3),
    years: number(3, 30, 10),
    hourly_rate_eur: number(0, 100, 25),
    income_tax_percent: number(0, 60, 35),
    budget_eur: number(1000, 500000, 25000),
  },
  additionalProperties: false,
};

// Share of plots let in year one, two, three and later. A farm near Stuttgart had about 40 plots in
// its first year and 51 of 80 at the start of the second.
const CASES = {
  base: { let: [0.35, 0.45, 0.55], setup: 1, hours: 1, land: 0.9 },
  stress: { let: [0.2, 0.35, 0.45], setup: 1.4, hours: 1.2, land: 0.75 },
  // Nobody comes: the buyer gives up after the third season and sells the field.
  severe: { let: [0.1, 0.15, 0.15], setup: 1.4, hours: 1, land: 0.6, stop: 3 },
};

function run(o, name) {
  const f = CASES[name];
  const plots = Math.min(MAX_PLOTS, Math.floor((o.area_m2 * PLOT_SHARE) / PLOT_M2));
  const planted = plots * PLOT_M2;
  const fees = o.price_eur * ((TAX[o.state] ?? 0.065) + 0.02) + 100;
  const setup = o.setup_eur * f.setup;
  const capital = o.price_eur + fees + setup;
  const years = f.stop || o.years;
  const cash = [{ t: 0, amount: -capital }];
  const paid = [{ t: 0, amount: -capital }];
  let last = null;
  for (let year = 1; year <= years; year++) {
    const share = f.let[Math.min(year, f.let.length) - 1];
    // Plots nobody rents need no seedlings, but the field is still worked.
    const income = planted * share * o.season_price_m2;
    const surplus = income - planted * share * o.variable_m2 - o.fixed_eur_year;
    const hours = (o.hours_fixed + o.hours_per_plot * plots * share) * f.hours;
    const tax = Math.max(0, (surplus * o.income_tax_percent) / 100);
    cash.push({ t: year, amount: surplus - tax });
    paid.push({ t: year, amount: surplus - tax - hours * o.hourly_rate_eur });
    last = { income, surplus, hours, let: Math.round(plots * share) };
  }
  const sale = o.price_eur * f.land * 0.97;
  cash.at(-1).amount += sale;
  paid.at(-1).amount += sale;
  const irr = (list) => {
    const r = calculateIRR(list);
    return r == null ? null : round2(r);
  };
  return {
    plots,
    plots_let: last.let,
    capital_eur: Math.round(capital),
    income_eur_year: Math.round(last.income),
    surplus_eur_year: Math.round(last.surplus),
    hours_year: Math.round(last.hours),
    eur_per_hour: round2(last.surplus / last.hours),
    land_sale_eur: Math.round(sale),
    profit_after_tax_eur: Math.round(cash.reduce((s, x) => s + x.amount, 0)),
    irr_cash_pct: irr(cash),
    irr_after_labour_pct: irr(paid),
  };
}

export function evaluateHarvestGarden(input) {
  const o = validate(HARVEST_SCHEMA, input);
  const base = run(o, 'base');
  const stress = run(o, 'stress');
  const severe = run(o, 'severe');
  const strict =
    base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
    stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct;
  const affordable = base.capital_eur <= o.budget_eur;
  const reasons = [];
  if (!affordable) reasons.push(`Kapitalbedarf ${base.capital_eur} € über Budget.`);
  if (!strict)
    reasons.push(
      `Nach ${o.hourly_rate_eur} € je Stunde für die eigene Arbeit bleiben im Plan ${base.irr_after_labour_pct ?? '–'} % und im schlechten Fall ${stress.irr_after_labour_pct ?? '–'} % im Jahr.`,
    );
  return {
    model: 'harvest_garden',
    verdict: strict && affordable ? 'PASS' : 'REJECT',
    reasons,
    base,
    stress,
    severe,
    // Money at risk if nobody comes: everything but the land's resale value.
    worst_loss_eur: Math.max(0, -severe.profit_after_tax_eur),
    assumptions: o,
  };
}

const FIELD = /acker|landwirtschaft|grünland|wiese|gartenland|kleingarten|feld/i;
const NOT_FIELD =
  /wald(?!e)|forst|teileigentum|wohnung|stellplatz|garage|familienhaus|wohnhaus|weinberg|steil|hanglage|biotop|naturschutz|sumpf|feuchtwiese|wochenendhaus/i;
const PARTIAL =
  /erbengemeinschaft\s*\d+\s*%|\d+\s*%\s*(?:anteil|erbengemeinschaft)|bruchteil|\d\/\d+\s*(?:mit)?(?:eigentums)?anteil/i;
const WANTED = /gesuch|suche|ankauf|zu kaufen gesucht|zu pachten|verpachte|tausch/i;

// Does an advert or court sale describe one usable field of the right size?
export function harvestField({ title = '', text = '', area_m2, price_eur }) {
  // Courts label every field "land- und forstwirtschaftlich genutzt".
  const plain = (t) =>
    clean(t).replace(/land- und forstwirtschaftlich\p{L}*/giu, 'landwirtschaftlich');
  const all = plain(`${title}. ${text}`);
  const faults = [];
  if (WANTED.test(title) || /\bGesuch\b/.test(text)) return null;
  if (!FIELD.test(all) || NOT_FIELD.test(plain(title))) return null;
  if (!area_m2 || area_m2 < 1500 || area_m2 > 12000 || !price_eur) return null;
  if (!/acker|gartenland|kleingarten/i.test(all) && /wiese|grünland|koppel|weide/i.test(all))
    faults.push('Wiese: Umpflügen ist oft verboten, erst beim Landwirtschaftsamt fragen.');
  if (price_eur / area_m2 < 0.4)
    faults.push('Preis unglaubwürdig niedrig: vermutlich Pacht je Jahr oder ein Gebot.');
  if (NOT_FIELD.test(all)) faults.push('Text nennt Wald, Hang, Weinberg oder Schutzgebiet.');
  if (PARTIAL.test(all)) faults.push('Nur ein Anteil steht zum Verkauf, nicht das ganze Stück.');
  if (/verpachtet(?!e? nicht)/i.test(all) && !/nicht verpachtet/i.test(all))
    faults.push('Verpachtet: erst die Kündigungsfrist klären, oft fast zwei Jahre.');
  // § 183 ZVG: no special right to end a lease after a partition auction.
  if (
    /Aufhebung der Gemeinschaft|Teilungsversteigerung/i.test(all) &&
    /p[aä]cht/i.test(all.replace(/nicht verpachtet/gi, ''))
  )
    faults.push('Teilungsversteigerung mit Pacht: kein Sonderkündigungsrecht (§ 183 ZVG).');
  if (/ohne (?:eigene )?(?:zuwegung|zufahrt)|keine (?:eigene )?(?:zuwegung|zufahrt)/i.test(all))
    faults.push('Keine Zufahrt.');
  return { faults };
}
