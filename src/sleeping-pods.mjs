// Sleeping barrels and pods on other people's campsites. The owner pays for them and keeps them in
// order; the campsite takes the bookings, cleans, and gets a share.
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// Person-nights of one rental unit a year on Brandenburg campsites in 2022: middle, lowest and
// highest quarter (campsite association BVCD, "Betriebswirtschaftliche Situation der
// Campingwirtschaft des Landes Brandenburg", 2024, table 20).
export const PERSON_NIGHTS = { median: 210.9, low: 126, high: 320.4 };
// What a pitch for tourists earns the campsite in a year (same table): the operator's alternative.
export const PITCH_YEAR = { median: 2345, low: 1530 };

// Fixed before the first result was known.
export const POD = {
  months: 60,
  leave_after: 24,
  most: 8,
  // Units in the study are mostly larger than a barrel for two.
  persons: 2.7,
  // Share of the year's nights in each month, January to December.
  season: [0, 0, 0.02, 0.08, 0.13, 0.16, 0.22, 0.22, 0.11, 0.06, 0, 0],
  kits: {
    bought: { base: 7000, stress: 8500, hours: 25, resale: { base: 0.5, stress: 0.3 } },
    self: { base: 4800, stress: 6300, hours: 90, resale: { base: 0.4, stress: 0.2 } },
  },
  base: { nights: PERSON_NIGHTS.median, price: 55, share: 0.45, upkeep_year: 270, setup: 800 },
  stress: { nights: PERSON_NIGHTS.low, price: 45, share: 0.4, upkeep_year: 400, setup: 1500 },
  setup_hours: 100,
  hours: { month: 1.5, pod_year: 10 },
};

/** Pods month by month, starting in January; new ones are bought each winter from the money left. */
export function podCase(
  scene,
  { kit = 'bought', first = 2, budget_eur = 20000, change = {} } = {},
  rule = BUSINESS_RULE,
) {
  const s = { ...POD[scene], ...change };
  const k = POD.kits[kit];
  const cost = change.cost ?? k[scene];
  const rate = rule.hourly_rate_eur;
  const nights = s.nights / POD.persons;
  const run = (months) => {
    let owned = 0;
    let cash = -s.setup;
    let lowest = cash;
    let hours = POD.setup_hours;
    let year_profit = 0;
    let last_year = 0;
    let last_hours = 0;
    const flows = [{ t: 0, amount: cash - hours * rate }];
    for (let m = 1; m <= months; m++) {
      const month = (m - 1) % 12;
      let spent = 0;
      let built = 0;
      if (month === 0) {
        [year_profit, last_hours] = [0, 0];
        // Nothing is bought in the last two years. Growth is paid from what the pods brought in.
        while (
          owned < POD.most &&
          (m === 1
            ? built < first && cash - spent - cost >= -budget_eur
            : m <= months - 24 && cash - spent - cost >= Math.min(lowest, -budget_eur * 0.9))
        ) {
          spent += cost;
          owned++;
          built++;
        }
      }
      const income = owned * nights * POD.season[month] * s.price * s.share;
      const surplus = income - (owned * s.upkeep_year) / 12;
      const h = built * k.hours + POD.hours.month + (owned * POD.hours.pod_year) / 12;
      const wear = (owned * cost * (1 - k.resale[scene])) / POD.months;
      year_profit += surplus - wear - h * rate;
      last_year = month === 0 ? surplus : last_year + surplus;
      last_hours += h - built * k.hours;
      const tax = month === 11 ? Math.max(0, year_profit) * (rule.tax_pct / 100) : 0;
      cash += surplus - spent;
      lowest = Math.min(lowest, cash);
      hours += h;
      flows.push({ t: m / 12, amount: surplus - spent - tax - h * rate });
    }
    const back = owned * cost * k.resale[scene];
    cash += back;
    flows.at(-1).amount += back;
    const left = flows.reduce((sum, f) => sum + f.amount, 0);
    const irr = calculateIRR(flows);
    return {
      months,
      pods: owned,
      nights_each: Math.round(nights),
      settled_eur_year: Math.round(last_year),
      hours_year: Math.round(last_hours),
      operator_eur_year: Math.round(nights * s.price * (1 - s.share)),
      hours: Math.round(hours),
      profit_before_tax_eur: Math.round(cash),
      earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
      capital_eur: Math.round(-lowest),
      surplus_after_own_pay_eur: Math.round(left),
      irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
    };
  };
  const whole = run(POD.months);
  return whole.settled_eur_year >= 0 ? whole : run(POD.leave_after);
}

export function judgePods(options = {}, rule = BUSINESS_RULE) {
  const budget = options.budget_eur ?? 20000;
  const base = podCase('base', options, rule);
  const stress = podCase('stress', options, rule);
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

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

export function podMarkdown({ budget_eur = 20000 } = {}) {
  const ways = [
    ['Selbst gebaut, Start mit einem', { kit: 'self', first: 1 }],
    ['Selbst gebaut, Start mit zwei', { kit: 'self', first: 2 }],
    ['Gekauft, Start mit zwei', { kit: 'bought', first: 2 }],
  ];
  const pct = (n) => Math.round(n * 100);
  return [
    '## Schlaffässer auf fremden Campingplätzen',
    '',
    `Der Platz vermietet und reinigt, die Einnahmen werden geteilt. Gemessen (BVCD-Studie Brandenburg, 2022): ${Math.round(PERSON_NIGHTS.median)} Personenübernachtungen je Mietunterkunft und Jahr, unteres Viertel ${PERSON_NIGHTS.low}, oberes Viertel ${Math.round(PERSON_NIGHTS.high)}. Angenommen: ${eur(POD.base.price)} je Nacht und ${pct(POD.base.share)} % Anteil, im schlechten Fall ${eur(POD.stress.price)} und ${pct(POD.stress.share)} %.`,
    '',
    '| Weg | Urteil | Fässer nach fünf Jahren | Überschuss im letzten Jahr | Stunden im Jahr | Geldeinsatz | Gewinn in fünf Jahren | nach bezahlter Eigenarbeit und Steuern | Schlechter Fall |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...ways.map(([name, options]) => {
      const { verdict, base, stress } = judgePods({ ...options, budget_eur });
      return `| ${name} | ${LABEL[verdict]} | ${base.pods} | ${eur(base.settled_eur_year)} | ${base.hours_year} | ${eur(base.capital_eur)} | ${eur(base.profit_before_tax_eur)} | ${eur(base.surplus_after_own_pay_eur)} | ${eur(stress.profit_before_tax_eur)} |`;
    }),
    '',
    `Der Betreiber muss mehr verdienen als mit dem leeren Stellplatz (im Mittel ${eur(PITCH_YEAR.median)} im Jahr, unteres Viertel ${eur(PITCH_YEAR.low)}). Deshalb kommen nur Plätze mit freien Parzellen infrage.`,
  ].join('\n');
}
