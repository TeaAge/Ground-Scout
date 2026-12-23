import { TAX, STATES } from './core.mjs';
import { germanTaxScenario } from './tax-scenario.mjs';

export const money = (n) => Math.round(n * 100) / 100;
const num = (defaultValue = 0, max = 100000000) => ({
  type: 'number',
  minimum: 0,
  maximum: max,
  default: defaultValue,
});
const pct = (d = 0) => num(d, 100);
const schema = (properties) => ({ type: 'object', properties, additionalProperties: false });
function validationError(message) {
  const e = new Error(message);
  e.code = 'VALIDATION_ERROR';
  return e;
}
export function validate(schema, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw validationError('Parameter müssen ein Objekt sein.');
  for (const k of Object.keys(input))
    if (!Object.hasOwn(schema.properties, k)) throw validationError('Unbekannter Parameter: ' + k);
  const out = {};
  for (const [k, s] of Object.entries(schema.properties)) {
    const v = Object.hasOwn(input, k) ? input[k] : s.default;
    if (v === undefined) {
      if (schema.required?.includes(k)) throw validationError('Pflichtfeld fehlt: ' + k);
      continue;
    }
    if (s.enum && !s.enum.includes(v)) throw validationError('Ungültige Auswahl: ' + k);
    if (s.type === 'number' || s.type === 'integer')
      if (
        typeof v !== 'number' ||
        !Number.isFinite(v) ||
        v < (s.minimum ?? -Infinity) ||
        v > (s.maximum ?? Infinity) ||
        (s.type === 'integer' && !Number.isInteger(v))
      )
        throw validationError('Ungültige Zahl: ' + k);
    if (
      s.type === 'string' &&
      (typeof v !== 'string' ||
        v.length < (s.minLength ?? 0) ||
        v.length > (s.maxLength ?? 5000) ||
        (s.pattern && !new RegExp(s.pattern).test(v)))
    )
      throw validationError('Ungültiger Text: ' + k);
    if (s.type === 'boolean' && typeof v !== 'boolean')
      throw validationError('Ungültiger Wahrheitswert: ' + k);
    if (
      s.type === 'array' &&
      (!Array.isArray(v) ||
        v.length > (s.maxItems ?? 100) ||
        v.length < (s.minItems ?? 0) ||
        (s.items?.enum && v.some((item) => !s.items.enum.includes(item))) ||
        (s.items?.type === 'string' && v.some((item) => typeof item !== 'string')))
    )
      throw validationError('Ungültige Liste: ' + k);
    if (s.type === 'object' && (!v || typeof v !== 'object' || Array.isArray(v)))
      throw validationError('Ungültiges Objekt: ' + k);
    out[k] = v;
  }
  return out;
}
const state = { type: 'string', enum: ['unknown', ...Object.keys(STATES)], default: 'unknown' };
export const RESALE_SCHEMA = schema({
  purchase_eur: num(12000),
  sale_eur: num(20000),
  state,
  acquisition_type: { type: 'string', enum: ['purchase', 'auction'], default: 'purchase' },
  budget_eur: num(20000),
  reserve_eur: num(3000),
  purchase_broker_percent: pct(),
  purchase_fee_percent: pct(2),
  purchase_fee_min_eur: num(750),
  other_purchase_costs_eur: num(),
  remaining_rights_cost_eur: num(),
  improvement_eur: num(),
  holding_months: { type: 'integer', minimum: 1, maximum: 600, default: 12 },
  monthly_costs_eur: num(25),
  loan_eur: num(),
  annual_interest_percent: pct(6),
  loan_setup_eur: num(),
  sale_broker_percent: pct(),
  sale_fixed_costs_eur: num(500),
  income_tax_reserve_percent: pct(),
  target_net_profit_eur: num(3000),
  stress_sale_discount_percent: pct(20),
  stress_extra_months: { type: 'integer', minimum: 0, maximum: 120, default: 12 },
  stress_extra_costs_eur: num(1500),
  marginal_income_tax_percent: { type: 'number', minimum: 0, maximum: 60 },
  prior_private_sales_5y: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
});

function transfer(base, rate) {
  return base <= 2500 ? 0 : base * rate;
}
export function calculateResale(input = {}) {
  const o = validate(RESALE_SCHEMA, input);
  if (o.purchase_eur <= 0 || o.sale_eur <= 0)
    throw new Error('Kaufpreis und Verkaufspreis müssen positiv sein.');
  if (o.loan_eur > o.purchase_eur)
    throw new Error('Das einfache Kreditmodell erlaubt höchstens den Kaufpreis als Darlehen.');
  if (o.reserve_eur >= o.budget_eur) throw new Error('Reserve muss kleiner als das Budget sein.');
  const rate = TAX[o.state] ?? 0.065;
  function scenario(sale, months, extra = 0) {
    const taxBase = o.purchase_eur + o.remaining_rights_cost_eur;
    const tax = transfer(taxBase, rate),
      fees = Math.max(o.purchase_fee_min_eur, (o.purchase_eur * o.purchase_fee_percent) / 100),
      broker = (o.purchase_eur * o.purchase_broker_percent) / 100;
    const entry =
      o.purchase_eur +
      o.remaining_rights_cost_eur +
      tax +
      fees +
      broker +
      o.other_purchase_costs_eur +
      o.improvement_eur +
      o.loan_setup_eur;
    const interest = (((o.loan_eur * o.annual_interest_percent) / 100) * months) / 12,
      holding = o.monthly_costs_eur * months;
    const operatingTotal = entry + holding + interest + extra;
    const selling = (sale * o.sale_broker_percent) / 100 + o.sale_fixed_costs_eur;
    const profit = sale - selling - operatingTotal,
      taxReserve = (Math.max(0, profit) * o.income_tax_reserve_percent) / 100;
    const equity = operatingTotal - o.loan_eur,
      peak = equity + o.reserve_eur;
    const net = profit - taxReserve;
    return {
      sale_eur: money(sale),
      holding_months: months,
      purchase_eur: o.purchase_eur,
      transfer_tax_eur: money(tax),
      purchase_fees_eur: money(fees),
      purchase_broker_eur: money(broker),
      entry_cost_eur: money(entry),
      holding_cost_eur: money(holding),
      loan_interest_eur: money(interest),
      extra_cost_eur: extra,
      sale_cost_eur: money(selling),
      total_project_cost_eur: money(operatingTotal + selling),
      profit_before_tax_reserve_eur: money(profit),
      income_tax_reserve_eur: money(taxReserve),
      profit_after_tax_reserve_eur: money(net),
      peak_equity_with_reserve_eur: money(peak),
      budget_status: peak <= o.budget_eur ? 'within_budget' : 'over_budget',
      equity_return_percent: equity > 0 ? money((net / equity) * 100) : null,
      annualized_equity_return_percent:
        equity > 0 && 1 + net / equity > 0
          ? money((Math.pow(1 + net / equity, 12 / months) - 1) * 100)
          : null,
    };
  }
  const base = scenario(o.sale_eur, o.holding_months),
    stress = scenario(
      o.sale_eur * (1 - o.stress_sale_discount_percent / 100),
      o.holding_months + o.stress_extra_months,
      o.stress_extra_costs_eur,
    ),
    upside = scenario(o.sale_eur * 1.1, o.holding_months);
  const denominator = 1 - o.sale_broker_percent / 100;
  const breakEven =
    denominator > 0
      ? (base.entry_cost_eur +
          base.holding_cost_eur +
          base.loan_interest_eur +
          o.sale_fixed_costs_eur) /
        denominator
      : null;
  // Numeric search also handles the €2,500 transfer-tax exemption and minimum fees.
  const maxPrice = (predicate) => {
    const at = (p) => {
      const effectiveLoan = Math.min(o.loan_eur, p),
        interest = (((effectiveLoan * o.annual_interest_percent) / 100) * o.holding_months) / 12,
        total =
          p +
          o.remaining_rights_cost_eur +
          transfer(p + o.remaining_rights_cost_eur, rate) +
          Math.max(o.purchase_fee_min_eur, (p * o.purchase_fee_percent) / 100) +
          (p * o.purchase_broker_percent) / 100 +
          o.other_purchase_costs_eur +
          o.improvement_eur +
          o.loan_setup_eur +
          o.monthly_costs_eur * o.holding_months +
          interest;
      return { total, loan: effectiveLoan };
    };
    if (!predicate(at(0))) return null;
    let lo = 0,
      hi = Math.max(o.sale_eur * 2, o.budget_eur * 2, 100000);
    for (let i = 0; i < 65; i++) {
      const p = (lo + hi) / 2;
      if (predicate(at(p))) lo = p;
      else hi = p;
    }
    return Math.floor(lo * 100) / 100;
  };
  const afterSale = o.sale_eur * (1 - o.sale_broker_percent / 100) - o.sale_fixed_costs_eur;
  const beforeTaxTarget = !o.target_net_profit_eur
    ? 0
    : o.income_tax_reserve_percent < 100
      ? o.target_net_profit_eur / (1 - o.income_tax_reserve_percent / 100)
      : Infinity;
  const targetMax = maxPrice(({ total }) => afterSale - total >= beforeTaxTarget),
    budgetMax = maxPrice(({ total, loan }) => total - loan + o.reserve_eur <= o.budget_eur);
  const notes = [
    'Szenario mit deinen Eingaben; Verkaufspreis, Haltedauer und Kosten sind keine Prognose.',
    'Reserve bleibt Liquidität und ist kein Aufwand. Darlehensrückzahlung wird nicht zusätzlich als Gewinnaufwand gezählt.',
    'Kredit: vereinfachte Zinsrechnung ohne Tilgung; jährliche Rendite unterstellt den Verkauf zum angegebenen Zeitpunkt.',
    'Gebühren sind eine Planungspauschale mit Mindestbetrag, keine Notar- oder Gerichtsabrechnung.',
    'Grunderwerbsteuer: bekanntes Bundesland, sonst 6,5 %. Freigrenze bis 2.500 € für den gesamten modellierten steuerpflichtigen Erwerb; weitere Tatbestände nicht modelliert.',
    'Einkommensteuerreserve ist ein frei gewählter Satz auf den positiven Modellgewinn, keine Berechnung des steuerpflichtigen Gewinns. Privatverkauf innerhalb von zehn Jahren und gewerblicher Grundstückshandel getrennt steuerlich prüfen.',
  ];
  if (!o.income_tax_reserve_percent)
    notes.push(
      'Es ist keine Einkommensteuerreserve angesetzt. Das bedeutet nicht, dass der Gewinn steuerfrei wäre.',
    );
  if (o.acquisition_type === 'auction')
    notes.push(
      'Bei Auktionen bestehenbleibende Rechte und weitere Steuer-/Gebührenbemessungsgrundlagen mit dem Gericht klären; dieses Modell ersetzt die Versteigerungsbedingungen nicht.',
    );
  const tax_scenario = germanTaxScenario({
    profit_eur: base.profit_before_tax_reserve_eur,
    holding_months: o.holding_months,
    marginal_income_tax_percent: o.marginal_income_tax_percent ?? null,
    prior_private_sales_5y: o.prior_private_sales_5y ?? 0,
  });
  return {
    inputs: o,
    scenario_only: true,
    sale_price_verified: false,
    cost_completeness_verified: false,
    tax_assessment_verified: false,
    tax_advice: false,
    tax_verified: false,
    investment_ready: false,
    financial_stress_status:
      stress.profit_after_tax_reserve_eur < 0
        ? 'loss_in_stress_scenario'
        : 'nonnegative_in_stress_scenario',
    transfer_tax_rate: rate,
    scenarios: { base, stress, upside },
    tax_scenario,
    break_even_sale_eur: breakEven === null ? null : money(breakEven),
    max_purchase_for_target_profit_eur: targetMax,
    max_purchase_for_budget_eur: budgetMax,
    recommended_scenario_price_ceiling_eur:
      targetMax === null || budgetMax === null ? null : Math.min(targetMax, budgetMax),
    price_ceiling_basis:
      'base_scenario_only; use underwrite_land_scenario for stress and capital constraint',
    notes,
    sources: [
      'https://www.gesetze-im-internet.de/estg/__23.html',
      'https://www.gesetze-im-internet.de/grestg_1983/__3.html',
      'https://ksth.bundesfinanzministerium.de/esth/2025/B-Anhaenge/Anhang-17/inhalt.html',
    ],
  };
}

export const AUCTION_SCHEMA = schema({
  valuation_eur: num(20000),
  cash_bid_eur: num(12000),
  remaining_rights_eur: num(),
  minimum_cash_bid_eur: num(),
  limits_status: {
    type: 'string',
    enum: ['unknown', 'active', 'removed_by_court'],
    default: 'unknown',
  },
  days_to_distribution: { type: 'integer', minimum: 0, maximum: 730, default: 60 },
  annual_interest_percent: pct(4),
  fees_eur: num(750),
  tax_base_eur: num(),
  state,
  budget_eur: num(20000),
  project_costs_eur: num(),
  reserve_eur: num(3000),
  security_requirement_eur: num(),
});
export function calculateAuction(input = {}) {
  const o = validate(AUCTION_SCHEMA, input);
  if (!o.valuation_eur || !o.cash_bid_eur)
    throw new Error('Verkehrswert und Bargebot müssen positiv sein.');
  if (o.reserve_eur >= o.budget_eur) throw new Error('Reserve muss kleiner als das Budget sein.');
  const totalBid = o.cash_bid_eur + o.remaining_rights_eur,
    ratio = totalBid / o.valuation_eur;
  const security = money(Math.max(o.valuation_eur * 0.1, o.security_requirement_eur)),
    interest = money(
      (((o.cash_bid_eur * o.annual_interest_percent) / 100) * o.days_to_distribution) / 365,
    );
  const taxbase = o.tax_base_eur || totalBid,
    tax = money(transfer(taxbase, TAX[o.state] ?? 0.065));
  const economic =
    o.cash_bid_eur + o.remaining_rights_eur + tax + interest + o.fees_eur + o.project_costs_eur;
  const gates = [];
  if (o.limits_status === 'unknown')
    gates.push('Wertgrenzen beim Gericht bestätigen; aus der Terminnummer nicht ableiten.');
  if (o.limits_status === 'active' && ratio < 0.5)
    gates.push(
      'Unter 50 % einschließlich Kapitalwert bestehenbleibender Rechte: § 85a ZVG kann den Zuschlag verhindern; gesetzliche Ausnahmen prüfen.',
    );
  if (o.limits_status === 'active' && ratio < 0.7)
    gates.push(
      'Unter 70 % einschließlich Kapitalwert bestehenbleibender Rechte: berechtigter Gläubiger kann nach § 74a ZVG Versagung beantragen.',
    );
  if (o.minimum_cash_bid_eur && o.cash_bid_eur < o.minimum_cash_bid_eur)
    gates.push('Bargebot liegt unter dem eingetragenen geringsten Bargebot.');
  if (!o.minimum_cash_bid_eur) gates.push('Geringstes Bargebot ist noch nicht dokumentiert.');
  return {
    inputs: o,
    total_bid_for_value_limits_eur: money(totalBid),
    bid_to_valuation_percent: money(ratio * 100),
    security_liquidity_eur: security,
    security_requirement_verified: false,
    security_amount_basis: o.security_requirement_eur
      ? 'max_of_standard_and_declared_requirement'
      : 'standard_10_percent_scenario_higher_requirement_unresolved',
    security_is_additional_cost: false,
    statutory_interest_scenario_eur: interest,
    transfer_tax_scenario_eur: tax,
    economic_commitment_eur: money(economic),
    economic_commitment_with_reserve_eur: money(economic + o.reserve_eur),
    cash_outlay_scenario_eur: money(economic - o.remaining_rights_eur),
    budget_status: 'unknown',
    economic_model_budget_status:
      economic + o.reserve_eur <= o.budget_eur ? 'within_budget' : 'over_budget',
    auction_terms_verified: false,
    reachable_award_verified: false,
    security_plus_reserve_eur: money(security + o.reserve_eur),
    security_liquidity_status:
      security + o.reserve_eur <= o.budget_eur ? 'within_budget' : 'over_budget',
    review_gates: gates,
    notes: [
      'Sicherheit grundsätzlich 10 % des gerichtlich festgesetzten Verkehrswerts, nicht 10 % des Gebots. § 68 Abs. 2/3 ZVG kann höhere Sicherheit vorsehen; security_requirement_eur berücksichtigt eine ausdrücklich eingetragene höhere Forderung. Sie wird nicht zusätzlich zum Kaufpreis gezählt; zeitweise gebundene Liquidität beachten.',
      'Bestehenbleibende Rechte sind wirtschaftliche Belastungen; Kapitalwert bedeutet nicht zwingend sofortige Barauszahlung.',
      '4 % einfacher Jahreszins als gesetzlicher Regelfall nach §§ 49 ZVG, 246 BGB; durch zulässige Hinterlegung und Verfahrensdetails kann sich der Betrag ändern.',
      'Keine automatische Freigabe des Zuschlags. Termin, Gutachten, Rechte, geringstes Gebot, Sicherheitsform und Zahlungsfristen mit dem zuständigen Gericht klären.',
    ],
    sources: [
      'https://www.gesetze-im-internet.de/zvg/__68.html',
      'https://www.gesetze-im-internet.de/zvg/__69.html',
      'https://www.gesetze-im-internet.de/zvg/__74a.html',
      'https://www.gesetze-im-internet.de/zvg/__85a.html',
      'https://www.gesetze-im-internet.de/zvg/__49.html',
      'https://www.gesetze-im-internet.de/bgb/__246.html',
    ],
  };
}

export const USE_SCHEMA = schema({
  mode: {
    type: 'string',
    enum: ['agricultural_lease', 'solar_lease', 'parking_storage', 'solar_operation'],
    default: 'agricultural_lease',
  },
  land_all_in_eur: num(15000),
  setup_eur: num(),
  area_m2: num(3000),
  annual_rent_per_ha_eur: num(357),
  annual_rent_eur: num(),
  annual_operating_cost_eur: num(100),
  vacancy_percent: pct(5),
  annual_escalation_percent: pct(),
  years: { type: 'integer', minimum: 1, maximum: 60, default: 20 },
  discount_rate_percent: pct(5),
  terminal_land_value_eur: num(15000),
  terminal_cost_eur: num(),
  start_delay_years: { type: 'integer', minimum: 0, maximum: 30, default: 0 },
  power_kwp: num(10, 1000000),
  yield_kwh_per_kwp: num(950, 5000),
  electricity_price_eur_per_kwh: num(0.0619, 10),
  annual_degradation_percent: pct(0.5),
  solar_capex_eur: num(18000),
  grid_connection_eur: num(5000),
  replacement_year: { type: 'integer', minimum: 0, maximum: 60, default: 12 },
  replacement_eur: num(2000),
  budget_eur: num(20000),
  permission_status: {
    type: 'string',
    enum: ['unknown', 'claimed', 'documented', 'blocked'],
    default: 'unknown',
  },
});
export function calculateUse(input = {}) {
  const o = validate(USE_SCHEMA, input);
  if (!o.area_m2) throw new Error('Fläche muss positiv sein.');
  const pv = o.mode === 'solar_operation';
  const capex =
    o.land_all_in_eur + o.setup_eur + (pv ? o.solar_capex_eur + o.grid_connection_eur : 0);
  const annualRevenue = pv
    ? o.power_kwp * o.yield_kwh_per_kwp * o.electricity_price_eur_per_kwh
    : o.mode === 'agricultural_lease'
      ? (o.area_m2 / 10000) * o.annual_rent_per_ha_eur
      : o.annual_rent_eur;
  let cumulative = -capex,
    npv = -capex,
    payback = null;
  const flows = [];
  for (let y = 1; y <= o.years; y++) {
    const active = y > o.start_delay_years;
    const revenue = active
      ? annualRevenue *
        Math.pow(1 + o.annual_escalation_percent / 100, y - o.start_delay_years - 1) *
        (pv ? Math.pow(1 - o.annual_degradation_percent / 100, y - o.start_delay_years - 1) : 1) *
        (1 - o.vacancy_percent / 100)
      : 0;
    const operating =
        o.annual_operating_cost_eur * Math.pow(1 + o.annual_escalation_percent / 100, y - 1),
      replacement = pv && y === o.replacement_year ? o.replacement_eur : 0;
    const net = revenue - operating - replacement;
    cumulative += net;
    if (payback === null && cumulative >= 0) payback = y;
    const terminal = y === o.years ? o.terminal_land_value_eur - o.terminal_cost_eur : 0,
      total = net + terminal;
    npv += total / Math.pow(1 + o.discount_rate_percent / 100, y);
    flows.push({
      year: y,
      revenue_eur: money(revenue),
      operating_eur: money(operating),
      replacement_eur: replacement,
      operating_cashflow_eur: money(net),
      terminal_cashflow_eur: terminal,
      cumulative_before_land_sale_eur: money(cumulative),
      total_cashflow_eur: money(total),
    });
  }
  return {
    inputs: o,
    initial_investment_eur: money(capex),
    annual_revenue_before_vacancy_eur: money(annualRevenue),
    first_active_year_cashflow_eur:
      flows.find((x) => x.year > o.start_delay_years)?.operating_cashflow_eur ?? null,
    operating_payback_year: payback,
    net_present_value_eur: money(npv),
    total_cash_surplus_with_terminal_eur: money(
      cumulative + o.terminal_land_value_eur - o.terminal_cost_eur,
    ),
    budget_status: capex <= o.budget_eur ? 'within_budget' : 'over_budget',
    permission_verified: false,
    investment_ready: false,
    implementation_status:
      o.permission_status === 'documented'
        ? 'permission_claimed_by_user'
        : o.permission_status === 'blocked'
          ? 'blocked'
          : 'permission_unresolved',
    cashflows: flows,
    notes: [
      'Barwert enthält den separat eingetragenen Restwert des Grundstücks; Betrieb amortisiert sich erst bei positiver kumulierter Zahlung ohne Restwert.',
      'Keine automatische Prüfung von Baurecht, Vertragswirksamkeit, Steuern, Kreditfinanzierung oder Netzanschluss. Betriebseinnahmen hängen von den eingetragenen Annahmen ab.',
      '357 €/ha/Jahr ist der bundesweite landwirtschaftliche Pachtmittelwert 2023, kein Angebot für dein Grundstück.',
      'PV: 6,19 ct/kWh ist ein veröffentlichter EEG-Satz für bestimmte förderfähige sonstige Anlagen bei Inbetriebnahme August–Dezember 2026. Förderfähigkeit, Leistungsstufen, Vermarktung und späterer Stichtag müssen passen.',
      'Pacht an einen Solarentwickler setzt eine konkret geeignete Fläche und einen belastbaren Vertrag voraus. Parken/Lagerung sind ohne Nutzungszulässigkeit kein realisierbarer Ertrag.',
    ],
    sources: [
      'https://bmel-statistik.de/landwirtschaft/landwirtschaftliche-betriebe/pachtpreise-und-kaufwerte',
      'https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/ErneuerbareEnergien/EEG_Foerderung/start.html',
      'https://www.gesetze-im-internet.de/bbaug/__35.html',
    ],
  };
}

export const DEVELOPMENT_SCHEMA = schema({
  strategy: {
    type: 'string',
    enum: ['building', 'tiny_house', 'garage', 'subdivision'],
    default: 'building',
  },
  purchase_eur: num(12000),
  state,
  budget_eur: num(20000),
  reserve_eur: num(3000),
  purchase_fee_min_eur: num(750),
  purchase_fee_percent: pct(2),
  purchase_broker_percent: pct(),
  floor_area_m2: num(80, 100000),
  construction_eur_per_m2: num(2000, 100000),
  planning_percent: pct(12),
  permits_eur: num(1000),
  survey_eur: num(1500),
  demolition_eur: num(),
  earthworks_eur: num(5000),
  connections_eur: num(10000),
  drainage_eur: num(3000),
  outdoor_works_eur: num(4000),
  subdivision_eur: num(),
  contingency_percent: pct(15),
  project_months: { type: 'integer', minimum: 1, maximum: 120, default: 18 },
  monthly_costs_eur: num(100),
  loan_eur: num(),
  annual_interest_percent: pct(6),
  average_loan_draw_percent: pct(50),
  financing_fees_eur: num(),
  sale_eur: num(240000),
  sale_broker_percent: pct(3.57),
  sale_fixed_costs_eur: num(1500),
  income_tax_reserve_percent: pct(),
  stress_sale_discount_percent: pct(20),
  stress_cost_increase_percent: pct(20),
  stress_extra_months: { type: 'integer', minimum: 0, maximum: 120, default: 12 },
});
export function calculateDevelopment(input = {}) {
  const o = validate(DEVELOPMENT_SCHEMA, input);
  if (!o.purchase_eur || !o.sale_eur)
    throw new Error('Kauf- und Verkaufspreis müssen positiv sein.');
  if (o.strategy !== 'subdivision' && (!o.floor_area_m2 || !o.construction_eur_per_m2))
    throw new Error('Baufläche und Baukosten je m² müssen positiv sein.');
  if (o.reserve_eur >= o.budget_eur)
    throw new Error('Reserve muss kleiner als das Eigenkapitalbudget sein.');
  const land =
    o.purchase_eur +
    transfer(o.purchase_eur, TAX[o.state] ?? 0.065) +
    Math.max(o.purchase_fee_min_eur, (o.purchase_eur * o.purchase_fee_percent) / 100) +
    (o.purchase_eur * o.purchase_broker_percent) / 100;
  const construction =
    o.strategy === 'subdivision' ? 0 : o.floor_area_m2 * o.construction_eur_per_m2;
  const site =
    o.demolition_eur +
    o.earthworks_eur +
    o.connections_eur +
    o.drainage_eur +
    o.outdoor_works_eur +
    o.subdivision_eur;
  const planning = (construction * o.planning_percent) / 100 + o.permits_eur + o.survey_eur;
  const development = construction + site + planning,
    contingency = (development * o.contingency_percent) / 100;
  if (o.loan_eur > land + development + contingency + o.financing_fees_eur)
    throw new Error('Darlehen darf die modellierten Projektkosten vor Zinsen nicht überschreiten.');
  function scenario(sale, months, costMultiplier) {
    const projectCost = land + (development + contingency) * costMultiplier + o.financing_fees_eur;
    const interest =
        (((((o.loan_eur * o.average_loan_draw_percent) / 100) * o.annual_interest_percent) / 100) *
          months) /
        12,
      holding = o.monthly_costs_eur * months;
    const total = projectCost + interest + holding,
      saleCost = (sale * o.sale_broker_percent) / 100 + o.sale_fixed_costs_eur,
      profit = sale - saleCost - total,
      taxReserve = (Math.max(0, profit) * o.income_tax_reserve_percent) / 100;
    const equity = Math.max(0, total - o.loan_eur) + o.reserve_eur;
    return {
      sale_eur: money(sale),
      months,
      project_cost_before_sale_eur: money(total),
      selling_cost_eur: money(saleCost),
      profit_before_tax_reserve_eur: money(profit),
      profit_after_tax_reserve_eur: money(profit - taxReserve),
      loan_interest_eur: money(interest),
      equity_needed_with_reserve_eur: money(equity),
      funding_gap_eur: money(Math.max(0, equity - o.budget_eur)),
      model_budget_status: equity <= o.budget_eur ? 'within_budget_model' : 'over_budget',
    };
  }
  const base = scenario(o.sale_eur, o.project_months, 1),
    stress = scenario(
      o.sale_eur * (1 - o.stress_sale_discount_percent / 100),
      o.project_months + o.stress_extra_months,
      1 + o.stress_cost_increase_percent / 100,
    );
  const d = 1 - o.sale_broker_percent / 100;
  return {
    inputs: o,
    scenario_only: true,
    permission_verified: false,
    financing_verified: false,
    sale_price_verified: false,
    investment_ready: false,
    cost_breakdown: {
      land_acquisition_eur: money(land),
      construction_eur: money(construction),
      site_and_connections_eur: money(site),
      planning_permits_survey_eur: money(planning),
      contingency_eur: money(contingency),
    },
    scenarios: { base, stress },
    break_even_sale_eur:
      d > 0 ? money((base.project_cost_before_sale_eur + o.sale_fixed_costs_eur) / d) : null,
    notes: [
      'Alle Vorgabewerte sind Rechenbeispiele, keine Baukostenangebote oder Prognosen. Grundstück, Fläche, zulässige Bebauung und Verkaufserlös müssen konkret belegt werden.',
      'Baukosten pro m² beziehen sich auf die eingegebene gesamte Kalkulationsfläche; Umfang und enthaltene Leistungen mit einem Angebot abgleichen. Zusatzpositionen nicht doppelt zählen.',
      'Steuer-/Gebührenmodell vereinfacht; Preise als Bruttobeträge einschließlich nicht abzugsfähiger Umsatzsteuer eingeben. Steuerreserve ist keine individuelle Steuerberechnung.',
      'Darlehen als Szenario mit durchschnittlichem Abrufanteil und ohne Tilgung. Bankzusage, Auszahlungsvoraussetzungen und tatsächliche Zahlungsfolge sind nicht verifiziert.',
      'Bau-, Teilungs- und Anschlussgenehmigungen, vollständige Leistungsangebote sowie kaufbereite Nachfrage fehlen diesem Rechner ohne externe Prüfung.',
    ],
    sources: [
      'https://www.gesetze-im-internet.de/bbaug/__30.html',
      'https://www.gesetze-im-internet.de/bbaug/__19.html',
      'https://www.gesetze-im-internet.de/estg/__23.html',
    ],
  };
}
