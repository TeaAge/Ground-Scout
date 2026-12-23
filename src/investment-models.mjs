import { STATES, TAX } from './core.mjs';
import { validate } from './finance.mjs';
import { germanTaxScenario } from './tax-scenario.mjs';

const round2 = (n) => Math.round(n * 100) / 100;
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export function calculateIRR(cashflows) {
  if (!Array.isArray(cashflows) || cashflows.length < 2) return null;
  const hasNeg = cashflows.some((c) => c.amount < 0);
  const hasPos = cashflows.some((c) => c.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const npv = (rate) => {
    let sum = 0;
    for (const c of cashflows) {
      sum += c.amount / Math.pow(1 + rate, c.t);
    }
    return sum;
  };

  // Late costs such as dismantling make the value negative again at very low rates. The search
  // therefore starts at zero: upwards for a profit, downwards for a loss.
  const total = npv(0);
  if (total === 0) return 0;
  const step = total > 0 ? 0.01 : -0.01;
  const limit = total > 0 ? 1000 : -0.99;
  let near = 0;
  let far = step;
  while (Math.sign(npv(far)) === Math.sign(total)) {
    if (total > 0 ? far >= limit : far <= limit) return null;
    near = far;
    far = total > 0 ? Math.min(limit, far * 1.2 + step) : Math.max(limit, far + step);
  }
  let lo = Math.min(near, far);
  let hi = Math.max(near, far);
  for (let i = 0; i < 90; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (fMid > 0) lo = mid;
    else hi = mid;
  }
  return round2(((lo + hi) / 2) * 100);
}

// One rule for strategies with paid own labour: clearly better than an ETF when things go to plan,
// and no loss of capital when several bad things happen at once.
export const DECISION_RULE = {
  base_irr_min_pct: 9,
  stress_irr_min_pct: 2,
  text: 'PASS: Basis-IRR nach Steuern und bezahlter Eigenarbeit mindestens 9 % (ETF nach Steuern rund 6 %), Stress-IRR mindestens 2 % und Kapitalbedarf im Budget.',
};

// Net present value at the benchmark rate: what the project adds beyond simply holding an ETF.
export function presentValue(cashflows, ratePct) {
  return round2(cashflows.reduce((sum, c) => sum + c.amount / (1 + ratePct / 100) ** c.t, 0));
}

const PV_SCHEMA = object(
  {
    kwp: { type: 'number', minimum: 0.1, maximum: 5000 },
    capex_material_eur: { type: 'number', minimum: 0, maximum: 10000000 },
    electrician_vnb_eur: { type: 'number', minimum: 0, maximum: 5000000 },
    annual_roof_lease_eur: { type: 'number', minimum: 0, maximum: 1000000 },
    specific_yield_kwh_per_kwp: { type: 'number', minimum: 200, maximum: 2000 },
    operation_years: { type: 'integer', minimum: 1, maximum: 30, default: 20 },
    eeg_tariff_mode: {
      type: 'string',
      enum: ['full_feed_in', 'partial_feed_in', 'direct_marketing'],
      default: 'full_feed_in',
    },
    direct_marketing_ct_kwh: { type: 'number', minimum: 0, maximum: 100, default: 8.5 },
    negative_price_haircut_pct: { type: 'number', minimum: 0, maximum: 60, default: 12 },
    has_imsys_steuerbox: { type: 'boolean', default: true },
    imsys_steuerbox_eur_year: { type: 'number', minimum: 0, maximum: 5000, default: 100 },
    insurance_maintenance_eur_year: { type: 'number', minimum: 0, maximum: 50000, default: 300 },
    inverter_replacement_eur: { type: 'number', minimum: 0, maximum: 500000, default: 2500 },
    inverter_replacement_year: { type: 'integer', minimum: 1, maximum: 25, default: 12 },
    degradation_pct_year: { type: 'number', minimum: 0, maximum: 5, default: 0.4 },
    vat_regime: {
      type: 'string',
      enum: ['zero_rated_12_3_ustg', 'regular_19pct', 'kleinunternehmer_19_ustg'],
      default: 'zero_rated_12_3_ustg',
    },
    estg_3_72_exempt: { type: 'boolean', default: true },
    marginal_income_tax_percent: { type: 'number', minimum: 0, maximum: 60, default: 30 },
    roof_static_and_easement_verified: { type: 'boolean', default: false },
    diy_hours: { type: 'number', minimum: 0, maximum: 5000, default: 120 },
    hourly_rate_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    min_hourly_wage_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    budget_eur: { type: 'number', minimum: 1, maximum: 100000000, default: 30000 },
    etf_benchmark_pct: { type: 'number', minimum: 0, maximum: 50, default: 7.5 },
  },
  [
    'kwp',
    'capex_material_eur',
    'electrician_vnb_eur',
    'annual_roof_lease_eur',
    'specific_yield_kwh_per_kwp',
  ],
);

const GARAGE_SCHEMA = object(
  {
    purchase_price_eur: { type: 'number', minimum: 1, maximum: 100000000 },
    state: { type: 'string', enum: [...Object.keys(STATES), 'unknown'] },
    monthly_rent_eur: { type: 'number', minimum: 1, maximum: 1000000 },
    diy_refurb_eur: { type: 'number', minimum: 0, maximum: 10000000 },
    acquisition_type: { type: 'string', enum: ['purchase', 'auction'], default: 'purchase' },
    notary_court_eur: { type: 'number', minimum: 0, maximum: 1000000 },
    broker_percent: { type: 'number', minimum: 0, maximum: 30, default: 0 },
    vacancy_pct: { type: 'number', minimum: 0, maximum: 100, default: 5 },
    non_recoverable_opex_eur_year: { type: 'number', minimum: 0, maximum: 1000000, default: 180 },
    building_share_pct: { type: 'number', minimum: 0, maximum: 100, default: 70 },
    afa_rate_pct: { type: 'number', minimum: 0, maximum: 10, default: 2 },
    holding_years: { type: 'integer', minimum: 1, maximum: 40, default: 10 },
    exit_price_eur: { type: 'number', minimum: 0, maximum: 100000000 },
    selling_cost_pct: { type: 'number', minimum: 0, maximum: 30, default: 2 },
    marginal_income_tax_percent: { type: 'number', minimum: 0, maximum: 60, default: 30 },
    prior_private_sales_5y: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
    is_ddr_pachtland: { type: 'boolean', default: false },
    diy_hours: { type: 'number', minimum: 0, maximum: 5000, default: 40 },
    hourly_rate_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    min_hourly_wage_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    budget_eur: { type: 'number', minimum: 1, maximum: 100000000, default: 20000 },
    etf_benchmark_pct: { type: 'number', minimum: 0, maximum: 50, default: 7.5 },
  },
  ['purchase_price_eur', 'state', 'monthly_rent_eur', 'diy_refurb_eur'],
);

const FLIP_SCHEMA = object(
  {
    purchase_bid_eur: { type: 'number', minimum: 1, maximum: 100000000 },
    vat_mode: { type: 'string', enum: ['none', 'included_gross', 'plus_19pct_net'] },
    refurb_parts_eur: { type: 'number', minimum: 0, maximum: 10000000 },
    transport_eur: { type: 'number', minimum: 0, maximum: 10000000 },
    expected_resale_gross_eur: { type: 'number', minimum: 1, maximum: 100000000 },
    resale_tax_mode: {
      type: 'string',
      enum: ['kleinunternehmer_19_ustg', 'margin_scheme_25a_ustg', 'regular_19pct'],
    },
    holding_days: { type: 'integer', minimum: 1, maximum: 1825 },
    buyer_premium_pct: { type: 'number', minimum: 0, maximum: 50, default: 0 },
    platform_fee_pct: { type: 'number', minimum: 0, maximum: 30, default: 0 },
    platform_fee_fixed_eur: { type: 'number', minimum: 0, maximum: 50000, default: 0 },
    marginal_income_tax_percent: { type: 'number', minimum: 0, maximum: 60, default: 25 },
    trade_tax_applies: { type: 'boolean', default: false },
    diy_hours: { type: 'number', minimum: 0, maximum: 5000, default: 15 },
    hourly_rate_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    min_hourly_wage_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    budget_eur: { type: 'number', minimum: 1, maximum: 100000000, default: 20000 },
    etf_benchmark_pct: { type: 'number', minimum: 0, maximum: 50, default: 7.5 },
  },
  [
    'purchase_bid_eur',
    'vat_mode',
    'refurb_parts_eur',
    'transport_eur',
    'expected_resale_gross_eur',
    'resale_tax_mode',
    'holding_days',
  ],
);

const RENTAL_SCHEMA = object(
  {
    purchase_price_eur: { type: 'number', minimum: 1, maximum: 100000000 },
    vat_mode: { type: 'string', enum: ['none', 'included_gross', 'plus_19pct_net'] },
    refurb_and_transport_eur: { type: 'number', minimum: 0, maximum: 10000000 },
    daily_rent_eur: { type: 'number', minimum: 1, maximum: 100000 },
    rental_days_per_year: { type: 'number', minimum: 1, maximum: 365 },
    buyer_premium_pct: { type: 'number', minimum: 0, maximum: 50, default: 0 },
    insurance_tuv_uvv_eur_year: { type: 'number', minimum: 0, maximum: 100000, default: 450 },
    storage_maintenance_eur_year: { type: 'number', minimum: 0, maximum: 100000, default: 400 },
    useful_life_years: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
    residual_value_eur: { type: 'number', minimum: 0, maximum: 100000000, default: 0 },
    handover_hours_per_rental: { type: 'number', minimum: 0, maximum: 24, default: 1 },
    avg_rental_duration_days: { type: 'number', minimum: 1, maximum: 90, default: 2 },
    diy_hours: { type: 'number', minimum: 0, maximum: 5000, default: 10 },
    hourly_rate_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    min_hourly_wage_eur: { type: 'number', minimum: 0, maximum: 500, default: 25 },
    marginal_income_tax_percent: { type: 'number', minimum: 0, maximum: 60, default: 30 },
    budget_eur: { type: 'number', minimum: 1, maximum: 100000000, default: 20000 },
    etf_benchmark_pct: { type: 'number', minimum: 0, maximum: 50, default: 7.5 },
  },
  [
    'purchase_price_eur',
    'vat_mode',
    'refurb_and_transport_eur',
    'daily_rent_eur',
    'rental_days_per_year',
  ],
);

const MODELS = {
  diy_pv_roof_lease: PV_SCHEMA,
  garage_parking_hold: GARAGE_SCHEMA,
  equipment_refurb_flip: FLIP_SCHEMA,
  equipment_rental: RENTAL_SCHEMA,
};

export const INVESTMENT_MODEL_SCHEMA = object(
  {
    model: { type: 'string', enum: Object.keys(MODELS) },
    parameters: {
      type: 'object',
      default: {},
      additionalProperties: true,
    },
  },
  ['model'],
);

// EEG Aug-Dec 2026 blended feed-in tariff in ct/kWh.
function eegBlendedTariffCt(kwp, mode, directCt) {
  if (mode === 'direct_marketing') return directCt;
  const tiers = mode === 'partial_feed_in' ? [7.7, 6.66, 5.44] : [12.22, 10.24, 10.24];
  const t1 = Math.min(kwp, 10);
  const t2 = Math.max(0, Math.min(kwp - 10, 30));
  const t3 = Math.max(0, kwp - 40);
  return round2((t1 * tiers[0] + t2 * tiers[1] + t3 * tiers[2]) / kwp);
}

function finalizeVerdict({
  model,
  equityRequired,
  budgetEur,
  irrBasePct,
  irrStressPct,
  etfBenchmarkPct,
  diyHoursTotal,
  hourlyRateEur,
  minHourlyWageEur,
  netProfitBase,
  netProfitStress,
  irrAfterDiyBasePct,
  irrAfterDiyStressPct,
  cashflowsBase,
  cashflowsStress,
  traps,
  details,
}) {
  const criticalTraps = traps.filter((t) => t.severity === 'critical');
  const excessBase = presentValue(cashflowsBase, etfBenchmarkPct);
  const excessStress = presentValue(cashflowsStress, etfBenchmarkPct);
  // Labour is only paid by what exceeds the passive alternative on the same capital.
  const effectiveWage = diyHoursTotal > 0 ? round2(excessBase / diyHoursTotal) : null;
  const wageOk = diyHoursTotal <= 0 || effectiveWage >= minHourlyWageEur;
  const budgetOk = equityRequired <= budgetEur;
  const stressOk = irrStressPct != null && irrStressPct >= 10 && excessStress > 0;

  let verdict;
  const reasons = [];
  if (criticalTraps.length) {
    verdict = 'REJECT';
    reasons.push(`Kritische Falle(n) erkannt: ${criticalTraps.map((t) => t.id).join(', ')}`);
  } else if (stressOk && budgetOk && wageOk) {
    verdict = 'PASS';
    reasons.push(
      `Stress-IRR (${irrStressPct} %) >= 10 %, Budget eingehalten und DIY-Stundenlohn ausreichend.`,
    );
  } else if (
    budgetOk &&
    irrBasePct != null &&
    irrBasePct >= etfBenchmarkPct &&
    irrStressPct != null &&
    irrStressPct > 0
  ) {
    verdict = 'MARGINAL';
    if (!stressOk) reasons.push(`Stress-IRR (${irrStressPct} %) liegt unter der 10-%-Hürde.`);
    if (!wageOk)
      reasons.push(
        `Effektiver DIY-Stundenlohn (${effectiveWage} EUR/h) unter Mindestsatz (${minHourlyWageEur} EUR/h).`,
      );
  } else {
    verdict = 'REJECT';
    if (!budgetOk)
      reasons.push(
        `Eigenkapitalbedarf (${round2(equityRequired)} EUR) übersteigt Budget (${round2(budgetEur)} EUR).`,
      );
    if (irrBasePct == null || irrBasePct < etfBenchmarkPct)
      reasons.push(
        `Basis-IRR (${irrBasePct ?? 'n/a'} %) unter ETF-Benchmark (${etfBenchmarkPct} % p.a.).`,
      );
    if (irrStressPct == null || irrStressPct < 10)
      reasons.push(`Stress-IRR (${irrStressPct ?? 'n/a'} %) deutlich unter Zielrendite.`);
    if (!wageOk)
      reasons.push(
        `Effektiver DIY-Stundenlohn (${effectiveWage} EUR/h) unter Mindestsatz (${minHourlyWageEur} EUR/h).`,
      );
  }

  return {
    status: 'scenario_complete',
    model,
    scenario_only: true,
    investment_ready: false,
    tax_advice: false,
    tax_verified: false,
    inputs_verified: false,
    equity_required_eur: round2(equityRequired),
    budget_eur: round2(budgetEur),
    within_budget: budgetOk,
    irr_base_pct: irrBasePct,
    irr_stress_pct: irrStressPct,
    etf_benchmark_pct: etfBenchmarkPct,
    etf_excess_irr_pct: irrBasePct != null ? round2(irrBasePct - etfBenchmarkPct) : null,
    etf_excess_stress_irr_pct: irrStressPct != null ? round2(irrStressPct - etfBenchmarkPct) : null,
    diy_hours_total: round2(diyHoursTotal),
    hourly_rate_eur: round2(hourlyRateEur),
    min_hourly_wage_eur: round2(minHourlyWageEur),
    imputed_diy_labor_cost_eur: round2(diyHoursTotal * hourlyRateEur),
    net_profit_base_eur: round2(netProfitBase),
    net_profit_stress_eur: round2(netProfitStress),
    excess_value_vs_etf_base_eur: excessBase,
    excess_value_vs_etf_stress_eur: excessStress,
    effective_diy_hourly_wage_eur: effectiveWage,
    effective_diy_hourly_wage_basis: 'present_value_above_etf_benchmark_per_hour',
    irr_after_diy_labor_base_pct: irrAfterDiyBasePct,
    irr_after_diy_labor_stress_pct: irrAfterDiyStressPct,
    traps_detected: traps,
    critical_traps: criticalTraps,
    red_team_verdict: verdict,
    verdict_reasons: reasons,
    model_details: details,
  };
}

function runPvModel(o) {
  const traps = [];
  const tariffCt = eegBlendedTariffCt(o.kwp, o.eeg_tariff_mode, o.direct_marketing_ct_kwh);
  const vatFactor = o.vat_regime === 'kleinunternehmer_19_ustg' ? 1.19 : 1;
  const baseCapex = (o.capex_material_eur + o.electrician_vnb_eur) * vatFactor;

  if (!o.has_imsys_steuerbox) {
    traps.push({
      id: 'SOLARSPITZENGESETZ_60PCT_CURTAILMENT',
      severity: 'warning',
      message:
        'Ohne iMSys/Steuerbox greift die gesetzliche 60-%-Wirkleistungsbegrenzung (Ertragsabschlag modelliert).',
    });
  }
  if (!o.roof_static_and_easement_verified) {
    traps.push({
      id: 'ROOF_LEASE_STATIC_EASEMENT_UNVERIFIED',
      severity: 'warning',
      message:
        'Dachstatik, Dachsanierungsrisiko und erstrangige Dienstbarkeit (Grundbuch) sind nicht verifiziert.',
    });
  }
  if (o.vat_regime === 'kleinunternehmer_19_ustg') {
    traps.push({
      id: 'PV_VAT_NOT_ZERO_RATED',
      severity: 'warning',
      message:
        'Fremddach-Gewerbeanlage erfüllt § 12 Abs. 3 UStG (0 % USt) oft nicht; 19 % USt auf Capex einkalkuliert.',
    });
  }
  if (o.kwp > 30 && o.estg_3_72_exempt) {
    traps.push({
      id: 'ESTG_3_72_LIMIT_REVIEW',
      severity: 'warning',
      message:
        'Über 30 kWp ist § 3 Nr. 72 EStG (Steuerfreiheit) objekt-/einheitenabhängig und nicht pauschal gesichert.',
    });
  }

  const runScenario = ({ revMult, opexMult, capexMult, includeDiyCost }) => {
    const capex = baseCapex * capexMult + (includeDiyCost ? o.diy_hours * o.hourly_rate_eur : 0);
    const curtailmentFactor = o.has_imsys_steuerbox ? 1 : 0.93;
    const negativePriceFactor = 1 - o.negative_price_haircut_pct / 100;
    const annualOpexBase =
      (o.annual_roof_lease_eur + o.imsys_steuerbox_eur_year + o.insurance_maintenance_eur_year) *
      opexMult;
    const afa = (baseCapex * capexMult) / o.operation_years;
    const cashflows = [{ t: 0, amount: -round2(capex) }];
    let totalInflow = 0;

    for (let y = 1; y <= o.operation_years; y++) {
      const deg = Math.pow(1 - o.degradation_pct_year / 100, y - 1);
      const kwhPaid =
        o.kwp * o.specific_yield_kwh_per_kwp * deg * negativePriceFactor * curtailmentFactor;
      const rev = ((kwhPaid * tariffCt) / 100) * revMult;
      const invReplace =
        y === o.inverter_replacement_year ? o.inverter_replacement_eur * opexMult : 0;
      const ebt = rev - annualOpexBase - invReplace - afa;
      const tax = !o.estg_3_72_exempt && ebt > 0 ? (ebt * o.marginal_income_tax_percent) / 100 : 0;
      const cf = round2(rev - annualOpexBase - invReplace - tax);
      totalInflow += cf;
      cashflows.push({ t: y, amount: cf });
    }
    return {
      capex: round2(capex),
      cashflows,
      irr: calculateIRR(cashflows),
      netProfit: round2(totalInflow - capex),
    };
  };

  const base = runScenario({ revMult: 1, opexMult: 1, capexMult: 1, includeDiyCost: false });
  const stress = runScenario({
    revMult: 0.85,
    opexMult: 1.2,
    capexMult: 1.1,
    includeDiyCost: false,
  });
  const baseDiy = runScenario({ revMult: 1, opexMult: 1, capexMult: 1, includeDiyCost: true });
  const stressDiy = runScenario({
    revMult: 0.85,
    opexMult: 1.2,
    capexMult: 1.1,
    includeDiyCost: true,
  });

  return finalizeVerdict({
    model: 'diy_pv_roof_lease',
    equityRequired: base.capex,
    budgetEur: o.budget_eur,
    irrBasePct: base.irr,
    irrStressPct: stress.irr,
    etfBenchmarkPct: o.etf_benchmark_pct,
    diyHoursTotal: o.diy_hours,
    hourlyRateEur: o.hourly_rate_eur,
    minHourlyWageEur: o.min_hourly_wage_eur,
    netProfitBase: base.netProfit,
    netProfitStress: stress.netProfit,
    irrAfterDiyBasePct: baseDiy.irr,
    irrAfterDiyStressPct: stressDiy.irr,
    cashflowsBase: base.cashflows,
    cashflowsStress: stress.cashflows,
    traps,
    details: {
      eeg_blended_tariff_ct_kwh: tariffCt,
      negative_price_haircut_pct: o.negative_price_haircut_pct,
      curtailment_60pct_active: !o.has_imsys_steuerbox,
      capex_total_eur: base.capex,
      year1_cashflow_eur: base.cashflows[1]?.amount ?? 0,
      cashflows_base: base.cashflows,
    },
  });
}

function runGarageModel(o) {
  const traps = [];
  if (o.is_ddr_pachtland) {
    traps.push({
      id: 'CRITICAL_DDR_PACHTLAND_SCHULDRANPG',
      severity: 'critical',
      message:
        'HARD-TRAP: Gebäude auf Fremdeigentum / DDR-Pachtland (SchuldRAnpG) — Kündigungs-, Abriss- und Pachtsprungrisiko (ab 2027 USt auf Kommunalpacht); kein regulärer Bodenwert!',
    });
  }
  const taxRate = TAX[o.state] ?? 0.065;
  const grest = o.purchase_price_eur <= 2500 ? 0 : o.purchase_price_eur * taxRate;
  const notaryCourt =
    o.notary_court_eur ??
    Math.max(750, o.purchase_price_eur * (o.acquisition_type === 'auction' ? 0.01 : 0.02));
  const brokerEur = (o.purchase_price_eur * o.broker_percent) / 100;
  const acquisitionBase = o.purchase_price_eur + grest + notaryCourt + brokerEur;
  const exitGrossDefault = o.exit_price_eur ?? o.purchase_price_eur + o.diy_refurb_eur * 0.5;

  const runScenario = ({ vacancyPct, opexMult, refurbMult, exitMult, includeDiyCost }) => {
    const refurb = o.diy_refurb_eur * refurbMult;
    const diyCost = includeDiyCost ? o.diy_hours * o.hourly_rate_eur : 0;
    const initialOutlay = acquisitionBase + refurb + diyCost;
    const afaBasis =
      (o.purchase_price_eur + grest + notaryCourt + brokerEur) * (o.building_share_pct / 100) +
      refurb;
    const annualAfa = (afaBasis * o.afa_rate_pct) / 100;
    const annualGrossRent = o.monthly_rent_eur * 12 * (1 - vacancyPct / 100);
    const annualOpex = o.non_recoverable_opex_eur_year * opexMult;
    const annualTaxable = annualGrossRent - annualOpex - annualAfa;
    const annualTax = annualTaxable > 0 ? (annualTaxable * o.marginal_income_tax_percent) / 100 : 0;
    const annualNetCf = round2(annualGrossRent - annualOpex - annualTax);

    const exitGross = exitGrossDefault * exitMult;
    const exitSellingCosts = (exitGross * o.selling_cost_pct) / 100;
    const bookValue = Math.max(0, acquisitionBase + refurb - annualAfa * o.holding_years);
    const capitalGain = exitGross - exitSellingCosts - bookValue;
    const taxScenario = germanTaxScenario({
      profit_eur: capitalGain,
      holding_months: o.holding_years * 12,
      marginal_income_tax_percent: o.marginal_income_tax_percent,
      prior_private_sales_5y: o.prior_private_sales_5y,
    });
    const exitTax = taxScenario.estg_23.estimated_tax_eur ?? 0;
    const netExit = round2(exitGross - exitSellingCosts - exitTax);

    const cashflows = [{ t: 0, amount: -round2(initialOutlay) }];
    let sumInflows = 0;
    for (let y = 1; y <= o.holding_years; y++) {
      const amt = round2(annualNetCf + (y === o.holding_years ? netExit : 0));
      sumInflows += amt;
      cashflows.push({ t: y, amount: amt });
    }
    return {
      initialOutlay: round2(initialOutlay),
      cashflows,
      irr: calculateIRR(cashflows),
      netProfit: round2(sumInflows - initialOutlay),
      annualNetCf,
      taxScenario,
    };
  };

  const base = runScenario({
    vacancyPct: o.vacancy_pct,
    opexMult: 1,
    refurbMult: 1,
    exitMult: 1,
    includeDiyCost: false,
  });
  const stress = runScenario({
    vacancyPct: Math.min(95, Math.max(o.vacancy_pct + 10, 15)),
    opexMult: 1.25,
    refurbMult: 1.25,
    exitMult: 0.85,
    includeDiyCost: false,
  });
  const baseDiy = runScenario({
    vacancyPct: o.vacancy_pct,
    opexMult: 1,
    refurbMult: 1,
    exitMult: 1,
    includeDiyCost: true,
  });
  const stressDiy = runScenario({
    vacancyPct: Math.min(95, Math.max(o.vacancy_pct + 10, 15)),
    opexMult: 1.25,
    refurbMult: 1.25,
    exitMult: 0.85,
    includeDiyCost: true,
  });

  return finalizeVerdict({
    model: 'garage_parking_hold',
    equityRequired: base.initialOutlay,
    budgetEur: o.budget_eur,
    irrBasePct: base.irr,
    irrStressPct: stress.irr,
    etfBenchmarkPct: o.etf_benchmark_pct,
    diyHoursTotal: o.diy_hours,
    hourlyRateEur: o.hourly_rate_eur,
    minHourlyWageEur: o.min_hourly_wage_eur,
    netProfitBase: base.netProfit,
    netProfitStress: stress.netProfit,
    irrAfterDiyBasePct: baseDiy.irr,
    irrAfterDiyStressPct: stressDiy.irr,
    cashflowsBase: base.cashflows,
    cashflowsStress: stress.cashflows,
    traps,
    details: {
      transfer_tax_eur: round2(grest),
      transfer_tax_rate: taxRate,
      notary_court_eur: round2(notaryCourt),
      broker_eur: round2(brokerEur),
      annual_net_cashflow_eur: base.annualNetCf,
      exit_tax_scenario: base.taxScenario,
      cashflows_base: base.cashflows,
    },
  });
}

function flipScenario(o, bid, { resaleMult, partsMult, extraDays, includeDiyCost }) {
  const vatInMult = o.vat_mode === 'plus_19pct_net' ? 1.19 : 1;
  const bidCash = bid * (1 + o.buyer_premium_pct / 100) * vatInMult;
  const parts = o.refurb_parts_eur * partsMult;
  const diyCost = includeDiyCost ? o.diy_hours * o.hourly_rate_eur : 0;
  const cashOutlay = bidCash + parts + o.transport_eur + diyCost;

  const resaleGross = o.expected_resale_gross_eur * resaleMult;
  const platformFees = (resaleGross * o.platform_fee_pct) / 100 + o.platform_fee_fixed_eur;

  let outputVat = 0;
  let inputVatCredit = 0;
  if (o.resale_tax_mode === 'margin_scheme_25a_ustg') {
    const margin = Math.max(0, resaleGross - bidCash);
    outputVat = (margin * 19) / 119;
  } else if (o.resale_tax_mode === 'regular_19pct') {
    outputVat = (resaleGross * 19) / 119;
    if (o.vat_mode === 'plus_19pct_net' || o.vat_mode === 'included_gross') {
      inputVatCredit += (bidCash * 19) / 119;
    }
    inputVatCredit += ((parts + o.transport_eur) * 19) / 119;
  }

  const preTaxProfit = resaleGross - outputVat - platformFees - cashOutlay + inputVatCredit;
  const effectiveTaxRate = o.marginal_income_tax_percent / 100 + (o.trade_tax_applies ? 0.035 : 0);
  const incomeTax = preTaxProfit > 0 ? preTaxProfit * Math.min(0.65, effectiveTaxRate) : 0;
  const netProfit = preTaxProfit - incomeTax;
  const days = o.holding_days + extraDays;
  const t = days / 365;
  const netProceeds = cashOutlay + netProfit;
  const cashflows = [
    { t: 0, amount: -round2(cashOutlay) },
    { t, amount: round2(netProceeds) },
  ];
  return {
    cashOutlay: round2(cashOutlay),
    netProceeds: round2(netProceeds),
    netProfit: round2(netProfit),
    outputVat: round2(outputVat),
    inputVatCredit: round2(inputVatCredit),
    incomeTax: round2(incomeTax),
    days,
    irr: calculateIRR(cashflows),
    cashflows,
  };
}

function runFlipModel(o) {
  const traps = [];
  if (o.resale_tax_mode === 'margin_scheme_25a_ustg' && o.vat_mode === 'plus_19pct_net') {
    traps.push({
      id: 'VAT_25A_INELIGIBLE_ON_NET_PURCHASE',
      severity: 'critical',
      message:
        '§ 25a UStG Differenzbesteuerung ist bei Einkauf mit ausgewiesener Umsatzsteuer (plus_19pct_net) unzulässig.',
    });
  }
  if (!o.trade_tax_applies) {
    traps.push({
      id: 'COMMERCIAL_FLIP_TAX_REVIEW',
      severity: 'warning',
      message:
        'An-/Verkauf mit Wiederholungsabsicht begründet regelmäßig gewerbliche Einkünfte (ESt, ggf. GewSt ab 24.500 EUR Freibetrag, USt-Grenzen beachten).',
    });
  }

  const base = flipScenario(o, o.purchase_bid_eur, {
    resaleMult: 1,
    partsMult: 1,
    extraDays: 0,
    includeDiyCost: false,
  });
  // Stress: -20% Erlös / +20% Teile / +60 Tage
  const stress = flipScenario(o, o.purchase_bid_eur, {
    resaleMult: 0.8,
    partsMult: 1.2,
    extraDays: 60,
    includeDiyCost: false,
  });
  const baseDiy = flipScenario(o, o.purchase_bid_eur, {
    resaleMult: 1,
    partsMult: 1,
    extraDays: 0,
    includeDiyCost: true,
  });
  const stressDiy = flipScenario(o, o.purchase_bid_eur, {
    resaleMult: 0.8,
    partsMult: 1.2,
    extraDays: 60,
    includeDiyCost: true,
  });

  // Reverse max_bid_eur where stress IRR >= 10% and equity <= budget_eur
  const passesAtBid = (bid) => {
    const s = flipScenario(o, bid, {
      resaleMult: 0.8,
      partsMult: 1.2,
      extraDays: 60,
      includeDiyCost: false,
    });
    const b = flipScenario(o, bid, {
      resaleMult: 1,
      partsMult: 1,
      extraDays: 0,
      includeDiyCost: false,
    });
    return b.cashOutlay <= o.budget_eur && s.irr != null && s.irr >= 10 && s.netProfit >= 0;
  };
  let maxBidEur = null;
  if (passesAtBid(1)) {
    let lo = 1;
    let hi = Math.max(o.expected_resale_gross_eur, o.budget_eur);
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (passesAtBid(mid)) lo = mid;
      else hi = mid;
    }
    maxBidEur = Math.floor(lo * 100) / 100;
  }

  return finalizeVerdict({
    model: 'equipment_refurb_flip',
    equityRequired: base.cashOutlay,
    budgetEur: o.budget_eur,
    irrBasePct: base.irr,
    irrStressPct: stress.irr,
    etfBenchmarkPct: o.etf_benchmark_pct,
    diyHoursTotal: o.diy_hours,
    hourlyRateEur: o.hourly_rate_eur,
    minHourlyWageEur: o.min_hourly_wage_eur,
    netProfitBase: base.netProfit,
    netProfitStress: stress.netProfit,
    irrAfterDiyBasePct: baseDiy.irr,
    irrAfterDiyStressPct: stressDiy.irr,
    cashflowsBase: base.cashflows,
    cashflowsStress: stress.cashflows,
    traps,
    details: {
      max_bid_eur: maxBidEur,
      output_vat_base_eur: base.outputVat,
      input_vat_credit_base_eur: base.inputVatCredit,
      income_tax_base_eur: base.incomeTax,
      holding_days_base: base.days,
      holding_days_stress: stress.days,
      cashflows_base: base.cashflows,
    },
  });
}

function runRentalModel(o) {
  const traps = [];
  const vatMult = o.vat_mode === 'plus_19pct_net' ? 1.19 : 1;
  const acqCash =
    o.purchase_price_eur * (1 + o.buyer_premium_pct / 100) * vatMult + o.refurb_and_transport_eur;
  const rentalsPerYear = o.rental_days_per_year / o.avg_rental_duration_days;
  const handoverHoursTotal = rentalsPerYear * o.handover_hours_per_rental * o.useful_life_years;
  const diyHoursTotal = o.diy_hours + handoverHoursTotal;

  if (o.vat_mode === 'plus_19pct_net') {
    traps.push({
      id: 'RENTAL_INPUT_VAT_ASSUMPTION',
      severity: 'warning',
      message:
        'Brutto-Anschaffung inkl. 19 % USt gerechnet; bei Regelbesteuerung Vorsteuerabzug und USt-Pflicht auf Mietumsätze separat berücksichtigen.',
    });
  }

  const runScenario = ({ utilMult, costMult, residMult, includeDiyCost }) => {
    const initialOutlay = acqCash + (includeDiyCost ? o.diy_hours * o.hourly_rate_eur : 0);
    const days = o.rental_days_per_year * utilMult;
    const annualRev = days * o.daily_rent_eur;
    const annualOpex =
      (o.insurance_tuv_uvv_eur_year + o.storage_maintenance_eur_year) * costMult +
      (includeDiyCost
        ? (days / o.avg_rental_duration_days) * o.handover_hours_per_rental * o.hourly_rate_eur
        : 0);
    const resid = o.residual_value_eur * residMult;
    const annualAfa = Math.max(0, (acqCash - resid) / o.useful_life_years);
    const ebt = annualRev - annualOpex - annualAfa;
    const annualTax = ebt > 0 ? (ebt * o.marginal_income_tax_percent) / 100 : 0;
    const annualCf = round2(annualRev - annualOpex - annualTax);

    const cashflows = [{ t: 0, amount: -round2(initialOutlay) }];
    let sumInflows = 0;
    for (let y = 1; y <= o.useful_life_years; y++) {
      const amt = round2(annualCf + (y === o.useful_life_years ? resid : 0));
      sumInflows += amt;
      cashflows.push({ t: y, amount: amt });
    }
    return {
      initialOutlay: round2(initialOutlay),
      cashflows,
      irr: calculateIRR(cashflows),
      netProfit: round2(sumInflows - initialOutlay),
      annualCf,
      annualOpex: round2(annualOpex),
    };
  };

  const base = runScenario({ utilMult: 1, costMult: 1, residMult: 1, includeDiyCost: false });
  // Stress: -25% Auslastung / +20% Kosten
  const stress = runScenario({
    utilMult: 0.75,
    costMult: 1.2,
    residMult: 0.8,
    includeDiyCost: false,
  });
  const baseDiy = runScenario({ utilMult: 1, costMult: 1, residMult: 1, includeDiyCost: true });
  const stressDiy = runScenario({
    utilMult: 0.75,
    costMult: 1.2,
    residMult: 0.8,
    includeDiyCost: true,
  });

  const annualDepreciation = Math.max(0, (acqCash - o.residual_value_eur) / o.useful_life_years);
  const breakEvenDays = round2(
    (o.insurance_tuv_uvv_eur_year + o.storage_maintenance_eur_year + annualDepreciation) /
      o.daily_rent_eur,
  );

  return finalizeVerdict({
    model: 'equipment_rental',
    equityRequired: base.initialOutlay,
    budgetEur: o.budget_eur,
    irrBasePct: base.irr,
    irrStressPct: stress.irr,
    etfBenchmarkPct: o.etf_benchmark_pct,
    diyHoursTotal,
    hourlyRateEur: o.hourly_rate_eur,
    minHourlyWageEur: o.min_hourly_wage_eur,
    netProfitBase: base.netProfit,
    netProfitStress: stress.netProfit,
    irrAfterDiyBasePct: baseDiy.irr,
    irrAfterDiyStressPct: stressDiy.irr,
    cashflowsBase: base.cashflows,
    cashflowsStress: stress.cashflows,
    traps,
    details: {
      break_even_rental_days_per_year: breakEvenDays,
      annual_net_cashflow_base_eur: base.annualCf,
      annual_opex_base_eur: base.annualOpex,
      handover_hours_total: round2(handoverHoursTotal),
      cashflows_base: base.cashflows,
    },
  });
}

export function evaluateInvestmentModel(input = {}) {
  const o = validate(INVESTMENT_MODEL_SCHEMA, input);
  const schema = MODELS[o.model];
  const params = o.parameters || {};
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('Modellparameter müssen ein Objekt sein.');
  }
  const unknown = Object.keys(params).filter(
    (k) =>
      ['__proto__', 'constructor', 'prototype'].includes(k) || !Object.hasOwn(schema.properties, k),
  );
  if (unknown.length) throw new Error('Unbekannte Modellfelder: ' + unknown.join(', '));

  const missing = (schema.required || [])
    .filter((k) => !Object.hasOwn(params, k) || params[k] === null || params[k] === undefined)
    .map((field) => ({
      field,
      expected_type: schema.properties[field].type,
      allowed_values: schema.properties[field].enum ?? null,
      question: `Explizite Annahme für ${field} angeben; fehlende Pflichtfelder bleiben unverrechnet.`,
    }));

  if (missing.length) {
    return {
      status: 'needs_inputs',
      model: o.model,
      missing,
      model_schema: schema,
      numeric_result: null,
      scenario_only: true,
      investment_ready: false,
      tax_advice: false,
      tax_verified: false,
    };
  }

  const cleanParams = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== null));
  const validated = validate(schema, cleanParams);

  if (o.model === 'diy_pv_roof_lease') return runPvModel(validated);
  if (o.model === 'garage_parking_hold') return runGarageModel(validated);
  if (o.model === 'equipment_refurb_flip') return runFlipModel(validated);
  return runRentalModel(validated);
}
