// Simple overnight places for motorhomes on ground that is already paved: the car park of a town, a
// club, a swimming pool or an inn. The owner gives the ground and gets a share; the operator pays
// for permit, signs and payment by app, and runs several sites. Nothing is dug: water, waste water
// and power would cost a town 16,000 € and more (Kiedrich, Edertal) and stay in the ground.
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// What is measured:
// - Average of 4,200 German sites: 75 let nights a year per place, 16 places, 14 € (dwif 2020 in the
//   planning guide of the German Tourism Association); experience ranges from 30 to 200 nights.
// - Leutkirch, 14 places with power and water, 12 €: 3,120 nights in 2024, 223 per place.
// - Worms, unpaved and without water or power: over 6,000 nights a year from 2010 on.
// - Rothenbuch, 12 places: only 800 to 1,000 € a year are left at 7 € a night.
// - Prices rose by 32 % from 2020 to 2025 (Federal Statistical Office).
// The guide counts 3.80 to 8 € running costs per night with power and staff; without power about half.
// All assumptions were fixed before the first result.
export const STOPS = {
  months: 60,
  most: 4,
  vat_limit_eur: 25000,
  vat_pct: 7,
  base: {
    places: 12,
    nights: 75,
    first_year: 0.6,
    price: 12,
    owner_share: 0.2,
    night_cost: 2,
    fixed_site: 60,
    fixed: 40,
    start: 400,
    permit: 1000,
    signs: 1200,
    site_every: 12,
    search_hours: 60,
    build_hours: 60,
  },
  stress: {
    places: 8,
    nights: 30,
    first_year: 0.6,
    price: 9,
    owner_share: 0.3,
    night_cost: 3,
    fixed_site: 90,
    fixed: 60,
    start: 700,
    permit: 2000,
    signs: 2000,
    site_every: 18,
    search_hours: 120,
    build_hours: 90,
  },
  hours: { site_month: 6, month: 2 },
  // The first site is judged after a full year; below this a month it is closed.
  test_months: 12,
  worth_eur: 150,
};

/** What one site leaves in an average month before tax and own pay. */
export function stopMonth(s, { first = false, vat = false } = {}) {
  const net = vat ? s.price / (1 + STOPS.vat_pct / 100) : s.price;
  const nights = (s.places * s.nights * (first ? s.first_year : 1)) / 12;
  return nights * (net * (1 - s.owner_share) - s.night_cost) - s.fixed_site;
}

export function stopCase(scene, { most = STOPS.most, change = {} } = {}, rule = BUSINESS_RULE) {
  const s = { ...STOPS[scene], ...change };
  const rate = rule.hourly_rate_eur;
  const opened = [];
  let cash = -s.start;
  let lowest = cash;
  let hours = 0;
  let h = 0;
  let surplus = 0;
  let year_sales = 0;
  let vat = false;
  const flows = [{ t: 0, amount: cash }];
  for (let m = 1; m <= STOPS.months; m++) {
    const passes = stopMonth(s) >= STOPS.worth_eur;
    let paid = 0;
    h = STOPS.hours.month + opened.length * STOPS.hours.site_month;
    // The next site is looked for only after the first has passed its year.
    const go_on = !opened.length || (passes && m > opened[0] + STOPS.test_months);
    const next = opened.length ? opened.at(-1) + s.site_every : 6;
    if (opened.length < most && go_on && m >= next && m <= STOPS.months - 24) {
      paid += s.permit + s.signs;
      h += s.search_hours + s.build_hours;
      opened.push(m);
    }
    surplus =
      opened.reduce((sum, at) => sum + stopMonth(s, { first: m < at + 12, vat }), 0) - s.fixed;
    year_sales += opened.reduce(
      (sum, at) => sum + (s.places * s.nights * s.price * (m < at + 12 ? s.first_year : 1)) / 12,
      0,
    );
    if (m % 12 === 0) {
      vat ||= year_sales > STOPS.vat_limit_eur;
      year_sales = 0;
    }
    const wear = (opened.length * (s.permit + s.signs)) / STOPS.months;
    const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
    cash += surplus - paid;
    lowest = Math.min(lowest, cash);
    hours += h;
    flows.push({ t: m / 12, amount: surplus - paid - tax - h * rate });
    if (opened.length && !passes && m >= opened[0] + STOPS.test_months) break;
  }
  const left = flows.reduce((sum, f) => sum + f.amount, 0);
  const irr = calculateIRR(flows);
  return {
    months: flows.length - 1,
    sites: opened.length,
    vat,
    settled_eur_month: Math.round(surplus),
    hours_month: Math.round(h * 10) / 10,
    hours: Math.round(hours),
    profit_before_tax_eur: Math.round(cash),
    earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
    capital_eur: Math.round(-lowest),
    surplus_after_own_pay_eur: Math.round(left),
    irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
  };
}

export function judgeStops(options = {}, rule = BUSINESS_RULE) {
  const budget = options.budget_eur ?? 20000;
  const base = stopCase('base', options, rule);
  const stress = stopCase('stress', options, rule);
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget &&
    -stress.profit_before_tax_eur <= (budget * rule.max_loss_share_of_budget_pct) / 100;
  return {
    verdict: !ok
      ? 'REJECT'
      : stress.profit_before_tax_eur >= rule.stress_profit_min_eur
        ? 'PASS'
        : 'MARGINAL',
    base,
    stress,
  };
}

/** Fewest let nights a year per place with which the plan still meets the rule, or null. */
export function nightsNeeded(options = {}, rule = BUSINESS_RULE) {
  for (let nights = 20; nights <= 200; nights += 5) {
    const base = stopCase('base', { ...options, change: { ...options.change, nights } }, rule);
    if ((base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct) return nights;
  }
  return null;
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

export function stopsMarkdown({ budget_eur = 20000 } = {}) {
  const { base, stress } = STOPS;
  const ways = [
    ['Bis zu vier Orte', {}],
    ['Nur ein Ort', { most: 1 }],
  ];
  return [
    '## Einfache Wohnmobilstellplätze auf befestigten Flächen',
    '',
    `Der Eigentümer stellt die Fläche und bekommt einen Anteil, bezahlt wird per App, ohne Strom und Wasser. Plan: ${base.places} Plätze, ${base.nights} Nächte je Platz und Jahr (deutscher Durchschnitt), ${eur(base.price)}. Schlechter Fall: ${stress.places} Plätze, ${stress.nights} Nächte, ${eur(stress.price)}.`,
    '',
    '| Weg | Urteil | Überschuss im Monat (Plan, vor Steuern) | Stunden im Monat | Plan nach fünf Jahren vor Steuern | Schlechter Fall |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    ...ways.map(([name, options]) => {
      const r = judgeStops({ ...options, budget_eur });
      return `| ${name} | ${LABEL[r.verdict]} | ${eur(r.base.settled_eur_month)} | ${String(r.base.hours_month).replace('.', ',')} | ${eur(r.base.profit_before_tax_eur)} | ${eur(r.stress.profit_before_tax_eur)} |`;
    }),
    '',
    `Nötig sind ${nightsNeeded()} Nächte je Platz und Jahr. Gemessen: Leutkirch 223, Rothenbuch bleiben mit zwölf Plätzen nur 800 bis 1.000 € im Jahr. Gemeinden kassieren auf eigenen Plätzen oft selbst per Park-App und brauchen dafür keinen Betreiber.`,
  ].join('\n');
}
