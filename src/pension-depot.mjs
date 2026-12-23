// The state-subsidised pension depot that starts on 1 January 2027 (Altersvorsorgereformgesetz,
// BGBl. 2026 I Nr. 156). The model compares it with the same funds in an ordinary depot.
import { clean } from './core.mjs';
import { validate } from './finance.mjs';
import { calculateIRR } from './investment-models.mjs';

export const PENSION_LAW = 'https://www.recht.bund.de/bgbl/1/2026/156/VO.html';
export const PENSION_PROVIDERS = 'https://www.kritische-anleger.de/altersvorsorge/vergleich/';
// Capital gains tax with solidarity surcharge on 70 % of the gain of an equity fund.
const FUND_TAX = 0.26375;
const TAXABLE_SHARE = 0.7;
const FULL_SUBSIDY_CONTRIBUTION = 1800;
const PAYOUT_YEARS = 20;

// No own labour and the same funds as an ordinary depot: the fair yardstick is that depot.
export const PASSIVE_RULE = {
  lead_min_pp: 1,
  stress_irr_min_pct: 2,
  early_exit_max_gap_pp: 1,
  text: 'Geförderte Anlage ohne Eigenarbeit: nach Steuern mindestens 1 Prozentpunkt im Jahr besser als dieselben Fonds im normalen Depot, Stress-IRR mindestens 2 % und bei vorzeitigem Ausstieg höchstens 1 Prozentpunkt schlechter.',
};

export const PENSION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['age'],
  properties: {
    age: { type: 'integer', minimum: 18, maximum: 63 },
    children: { type: 'integer', minimum: 0, maximum: 8, default: 0 },
    child_years: {
      type: 'integer',
      minimum: 0,
      maximum: 25,
      default: 10,
      description: 'Jahre, in denen noch Kindergeld fließt.',
    },
    contribution_eur: { type: 'number', minimum: 120, maximum: 6840, default: 1800 },
    budget_eur: { type: 'number', minimum: 120, maximum: 300000, default: 20000 },
    tax_now_pct: { type: 'number', minimum: 0, maximum: 60, default: 35 },
    tax_later_pct: {
      type: 'number',
      minimum: 0,
      maximum: 60,
      default: 25,
      description: 'Grenzsteuersatz im Ruhestand, nicht der Durchschnitt.',
    },
    saver_allowance_eur: {
      type: 'number',
      minimum: 0,
      maximum: 2000,
      default: 1000,
      description: 'Freier Sparerpauschbetrag; er entlastet nur das normale Depot.',
    },
    equity_return_pct: { type: 'number', minimum: -5, maximum: 12, default: 6 },
    safe_return_pct: { type: 'number', minimum: -2, maximum: 8, default: 2.5 },
    cost_pct: { type: 'number', minimum: 0, maximum: 3, default: 0.2 },
  },
};

// § 84 and § 85 EStG in the version from 2027; nothing below 120 € of own money (§ 86).
export function pensionSubsidy(contribution, children = 0) {
  if (contribution < 120) return 0;
  const basic =
    0.5 * Math.min(contribution, 360) +
    0.25 * Math.max(0, Math.min(contribution, FULL_SUBSIDY_CONTRIBUTION) - 360);
  return basic + children * Math.min(300, contribution);
}

// The tax office only pays what the deduction is worth beyond the subsidy (§ 10a EStG).
export function pensionTaxRefund(contribution, subsidy, taxPct) {
  if (!subsidy) return 0;
  const deductible = Math.min(contribution, FULL_SUBSIDY_CONTRIBUTION) + subsidy;
  return Math.max(0, (deductible * taxPct) / 100 - subsidy);
}

// Standard glide path of the law: at most 50 % shares five years and 30 % two years before payout.
const equityShare = (yearsLeft) => (yearsLeft > 5 ? 1 : yearsLeft > 2 ? 0.5 : 0.3);

function simulate(p, { crashPct = 0, exitYear = null } = {}) {
  const horizon = exitYear ?? 65 - p.age;
  const paidYears = Math.min(
    horizon,
    Math.max(1, Math.floor(p.budget_eur / p.contribution_eur + 1e-9)),
  );
  const rate = (left) =>
    (equityShare(left) * p.equity_return_pct +
      (1 - equityShare(left)) * p.safe_return_pct -
      p.cost_pct) /
    100;
  const pension = [];
  const plain = [];
  let depot = 0;
  let etf = 0;
  let own = 0;
  let subsidies = 0;
  let refunds = 0;
  let pending = 0;
  for (let y = 0; y < horizon; y++) {
    const r = rate(65 - p.age - y);
    depot *= 1 + r;
    etf *= 1 + r;
    // The subsidy for a year arrives around the middle of the following year.
    depot += pending * (1 + r / 2);
    pending = 0;
    if (y >= paidYears) continue;
    const subsidy = pensionSubsidy(p.contribution_eur, y < p.child_years ? p.children : 0);
    const refund = pensionTaxRefund(p.contribution_eur, subsidy, p.tax_now_pct);
    depot += p.contribution_eur * (1 + r / 2);
    etf += p.contribution_eur * (1 + r / 2);
    own += p.contribution_eur;
    subsidies += subsidy;
    refunds += refund;
    pending = subsidy;
    pension.push({ t: y + 0.5, amount: -p.contribution_eur });
    plain.push({ t: y + 0.5, amount: -p.contribution_eur });
    if (refund) pension.push({ t: y + 1.5, amount: refund });
  }
  depot = (depot + pending) * (1 - crashPct / 100);
  etf *= 1 - crashPct / 100;
  const facts = {
    own_payments_eur: Math.round(own),
    paid_years: paidYears,
    subsidies_eur: Math.round(subsidies),
    tax_refunds_eur: Math.round(refunds),
    depot_eur: Math.round(depot),
    plain_depot_eur: Math.round(etf),
  };
  const netFund = (value, cost) =>
    value -
    FUND_TAX * Math.max(0, TAXABLE_SHARE * Math.max(0, value - cost) - p.saver_allowance_eur);
  if (exitYear != null) {
    // Early withdrawal (§ 93 EStG): subsidies and refunds go back, the gain is taxed in full.
    const gain = Math.max(0, depot - own - subsidies);
    pension.push({
      t: horizon,
      amount: depot - subsidies - refunds - (gain * p.tax_now_pct) / 100,
    });
    plain.push({ t: horizon, amount: netFund(etf, own) });
  } else {
    const r = (0.3 * p.equity_return_pct + 0.7 * p.safe_return_pct - p.cost_pct) / 100;
    const annuity = Math.abs(r) < 1e-9 ? 1 / PAYOUT_YEARS : r / (1 - (1 + r) ** -PAYOUT_YEARS);
    const gross = depot * annuity;
    const grossPlain = etf * annuity;
    const plainCost = own / PAYOUT_YEARS;
    for (let k = 1; k <= PAYOUT_YEARS; k++) {
      pension.push({ t: horizon + k, amount: gross * (1 - p.tax_later_pct / 100) });
      plain.push({ t: horizon + k, amount: netFund(grossPlain, plainCost) });
    }
  }
  const sum = (flows) => Math.round(flows.reduce((s, f) => s + f.amount, 0));
  return {
    ...facts,
    capital_eur: Math.round(own),
    irr_after_labour_pct: calculateIRR(pension),
    plain_irr_pct: calculateIRR(plain),
    profit_eur: sum(pension),
    plain_profit_eur: sum(plain),
  };
}

export function evaluatePension(input) {
  const p = validate(PENSION_SCHEMA, input);
  const stressed = {
    ...p,
    equity_return_pct: Math.min(p.equity_return_pct, 2.5),
    safe_return_pct: Math.min(p.safe_return_pct, 1.5),
    cost_pct: Math.max(p.cost_pct, 0.5),
    tax_later_pct: Math.min(60, p.tax_later_pct + 10),
  };
  const base = simulate(p);
  const stress = simulate(stressed);
  const crash = simulate(p, { crashPct: 25 });
  const exitYear = Math.min(5, 65 - p.age);
  const early = simulate(p, { exitYear });
  const lead = Math.round((base.irr_after_labour_pct - base.plain_irr_pct) * 100) / 100;
  const exitGap = Math.round((early.plain_irr_pct - early.irr_after_labour_pct) * 100) / 100;
  const subsidy = pensionSubsidy(p.contribution_eur, p.child_years ? p.children : 0);
  const pass =
    lead >= PASSIVE_RULE.lead_min_pp &&
    stress.irr_after_labour_pct >= PASSIVE_RULE.stress_irr_min_pct &&
    exitGap <= PASSIVE_RULE.early_exit_max_gap_pp &&
    p.contribution_eur <= p.budget_eur;
  return {
    verdict: pass ? 'PASS' : lead > 0 ? 'MARGINAL' : 'REJECT',
    rule: PASSIVE_RULE.text,
    assumptions: p,
    first_year: {
      subsidy_eur: Math.round(subsidy),
      subsidy_pct: Math.round((subsidy / p.contribution_eur) * 100),
      tax_refund_eur: Math.round(pensionTaxRefund(p.contribution_eur, subsidy, p.tax_now_pct)),
    },
    base,
    stress,
    crash_at_retirement: crash,
    early_exit: { after_years: exitYear, ...early },
    lead_over_plain_pp: lead,
  };
}

// Reads the public cost comparison: rank, product, cost per year and whether it is certified.
export function pensionProviders(html) {
  const text = clean(
    String(html || '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replaceAll('&nbsp;', ' '),
  );
  const starts = [...text.matchAll(/(?:^|\s)(\d{1,2})\. ([^€.]{3,80}?) [\d.]+ € /g)];
  return starts.flatMap((m, i) => {
    const part = text.slice(m.index, starts[i + 1]?.index ?? m.index + 6000);
    const cost = /Kosten pro Jahr ([\d,]+) %/.exec(part);
    if (!cost) return [];
    return [
      {
        name: clean(m[2]),
        cost_pct: Number(cost[1].replace(',', '.')),
        certified: /Zertifizierung zertifiziert/.test(part),
      },
    ];
  });
}
