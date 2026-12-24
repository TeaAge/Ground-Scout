// Advertising boards on other people's walls and fences, let to local firms by the year. Much work
// for each site at the start, then an invoice a year. Paper posters of big agencies are left out.
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// Fixed before the first result was known. Agencies name 400 to 2,000 € a year for the owner of a
// wall with a large board (standortakquise.com, wir-mieten-ihre-werbeflaeche.de).
export const BOARD = {
  months: 60,
  leave_after: 18,
  most: 15,
  base: {
    rent: 180,
    let_share: 0.65,
    board: 900,
    application: 300,
    refused: 0.4,
    site_every: 2,
    wait: 4,
    ground_year: 900,
    owner_share: 0.35,
    customer_stays: 24,
    site_hours: 20,
    customer_hours: 12,
    setup: 1000,
    running: 60,
  },
  stress: {
    rent: 110,
    let_share: 0.4,
    board: 1400,
    application: 450,
    refused: 0.6,
    site_every: 4,
    wait: 8,
    ground_year: 1200,
    owner_share: 0.5,
    customer_stays: 12,
    site_hours: 30,
    customer_hours: 20,
    setup: 1500,
    running: 80,
  },
  setup_hours: 60,
  hours: { month: 2, site: 0.4 },
};

/**
 * Boards month by month. `deal`: 'share' gives the owner a part of what customers pay, 'fixed' a
 * yearly rent, 'let' takes over boards that already stand for `site.rent_eur` a month.
 */
export function boardCase(
  scene,
  { deal = 'share', budget_eur = 20000, change = {}, site = {} } = {},
  rule = BUSINESS_RULE,
) {
  const s = { ...BOARD[scene], ...change };
  const rate = rule.hourly_rate_eur;
  const standing = deal === 'let';
  const tries = standing ? 1 : 1 / (1 - s.refused);
  const run = (months, last_new) => {
    let cash = -s.setup;
    let lowest = cash;
    let hours = BOARD.setup_hours;
    let applied = 0;
    let settled = 0;
    let settled_hours = 0;
    const built = [];
    const flows = [{ t: 0, amount: cash - hours * rate }];
    for (let m = 1; m <= months; m++) {
      let spent = 0;
      let h = BOARD.hours.month;
      const start_cost = standing ? 0 : s.application * tries;
      if (
        Math.floor(m / s.site_every) > applied &&
        applied < BOARD.most &&
        m <= last_new &&
        cash - start_cost - s.board >= -budget_eur
      ) {
        applied++;
        spent += start_cost;
        h += s.site_hours * tries;
        built.push(m + (standing ? 1 : s.wait));
      }
      const wait = built.filter((b) => b === m).length;
      if (!standing) spent += wait * s.board;
      const open = built.filter((b) => b <= m).length;
      // The first customers take half a year to find.
      const filled = built
        .filter((b) => b <= m)
        .reduce((sum, b) => sum + s.let_share * Math.min(1, (m - b + 1) / 6), 0);
      const income = filled * s.rent;
      const ground =
        deal === 'share'
          ? income * s.owner_share
          : open * (standing ? site.rent_eur : s.ground_year / 12);
      h += open * BOARD.hours.site + (filled / s.customer_stays) * s.customer_hours;
      h += wait * s.let_share * s.customer_hours;
      const surplus = income - ground - s.running;
      const wear = standing ? 0 : (open * s.board) / BOARD.months;
      const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
      cash += surplus - spent;
      lowest = Math.min(lowest, cash);
      hours += h;
      settled = surplus;
      settled_hours = h;
      flows.push({ t: m / 12, amount: surplus - spent - tax - h * rate });
    }
    const left = flows.reduce((sum, f) => sum + f.amount, 0);
    const irr = calculateIRR(flows);
    return {
      months,
      sites: built.filter((b) => b <= months).length,
      settled_eur_month: Math.round(settled),
      hours_month: Math.round(settled_hours * 10) / 10,
      hours: Math.round(hours),
      profit_before_tax_eur: Math.round(cash),
      earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
      capital_eur: Math.round(-lowest),
      surplus_after_own_pay_eur: Math.round(left),
      irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
    };
  };
  // Boards are worth nothing at the end, so none are built in the last two years.
  const whole = run(BOARD.months, BOARD.months - 24);
  return whole.settled_eur_month >= 0 ? whole : run(BOARD.leave_after, 12);
}

export function judgeBoards(options = {}, rule = BUSINESS_RULE) {
  const budget = options.budget_eur ?? 20000;
  const base = boardCase('base', options, rule);
  const stress = boardCase('stress', options, rule);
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

/** Smallest share of let boards with which the plan still meets the rule, or null. */
export function leastLet(options = {}, rule = BUSINESS_RULE) {
  for (let pct = 30; pct <= 100; pct += 5) {
    const change = { ...options.change, let_share: pct / 100 };
    const base = boardCase('base', { ...options, change }, rule);
    if ((base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct) return pct / 100;
  }
  return null;
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt' };
const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

export function boardMarkdown({ budget_eur = 20000 } = {}) {
  const ways = [
    ['Selbst bauen, Eigentümer bekommt einen Anteil', { deal: 'share' }],
    ['Selbst bauen, feste Pacht', { deal: 'fixed' }],
    ['Vorhandene Tafel für 60 € im Monat übernehmen', { deal: 'let', site: { rent_eur: 60 } }],
  ];
  return [
    '## Werbetafeln an fremden Wänden',
    '',
    `Plan: ${eur(BOARD.base.rent)} im Monat je vermieteter Tafel, ${BOARD.base.let_share * 100} % vermietet. Schlechter Fall: ${eur(BOARD.stress.rent)}, ${BOARD.stress.let_share * 100} % vermietet.`,
    '',
    '| Weg | Urteil | Überschuss im Monat (Plan) | Stunden im Monat | Plan nach fünf Jahren | je Stunde | Schlechter Fall |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...ways.map(([name, options]) => {
      const r = judgeBoards({ ...options, budget_eur });
      return `| ${name} | ${LABEL[r.verdict]} | ${eur(r.base.settled_eur_month)} | ${String(r.base.hours_month).replace('.', ',')} | ${eur(r.base.profit_before_tax_eur)} | ${eur(r.base.earned_per_hour_eur)} | ${eur(r.stress.profit_before_tax_eur)} |`;
    }),
    '',
    'Preise sind verlangte Mieten; bezahlte Mieten und Leerstand sind nicht veröffentlicht.',
  ].join('\n');
}
