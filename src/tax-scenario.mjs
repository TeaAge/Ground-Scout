// Non-binding German real estate tax & holding-period scenario helper (§ 23 EStG & 3-Objekt-Grenze).
// Never provides tax advice (tax_advice: false, tax_verified: false) and never overrides 0%-tax warnings.

const round2 = (n) => Math.round(n * 100) / 100;

export const ESTG_23_HOLDING_MONTHS = 120;
export const ESTG_23_FREIGRENZE_EUR = 1000;
export const THREE_OBJECT_LIMIT = 3;

export function germanTaxScenario({
  profit_eur = null,
  holding_months = null,
  marginal_income_tax_percent = null,
  prior_private_sales_5y = 0,
} = {}) {
  const profit = typeof profit_eur === 'number' && Number.isFinite(profit_eur) ? profit_eur : null;
  const months =
    typeof holding_months === 'number' && Number.isFinite(holding_months) && holding_months >= 0
      ? holding_months
      : null;
  const marginal =
    typeof marginal_income_tax_percent === 'number' &&
    Number.isFinite(marginal_income_tax_percent) &&
    marginal_income_tax_percent >= 0
      ? marginal_income_tax_percent
      : null;
  const priorSales =
    Number.isInteger(prior_private_sales_5y) && prior_private_sales_5y >= 0
      ? prior_private_sales_5y
      : 0;
  const totalSales5y = priorSales + 1;

  const withinTenYears = months === null ? null : months < ESTG_23_HOLDING_MONTHS;

  let commercialTradingRisk = 'below_3_object_threshold_unverified';
  if (totalSales5y > THREE_OBJECT_LIMIT) commercialTradingRisk = 'elevated_above_3_object_limit';
  else if (totalSales5y === THREE_OBJECT_LIMIT) commercialTradingRisk = 'at_3_object_threshold';

  let estg23Status = 'holding_period_unknown';
  let withinFreigrenze = false;
  let taxableProfitScenarioEur = null;
  let estimatedEstg23TaxEur = null;

  if (profit !== null && profit <= 0) {
    estg23Status = 'no_positive_modeled_profit';
    taxableProfitScenarioEur = 0;
    estimatedEstg23TaxEur = 0;
  } else if (withinTenYears === false) {
    estg23Status =
      commercialTradingRisk === 'elevated_above_3_object_limit'
        ? 'outside_10y_estg23_but_commercial_risk'
        : 'outside_10y_private_window_unverified';
    taxableProfitScenarioEur =
      commercialTradingRisk === 'elevated_above_3_object_limit' ? profit : 0;
    estimatedEstg23TaxEur =
      commercialTradingRisk === 'elevated_above_3_object_limit'
        ? marginal !== null && profit !== null
          ? round2((profit * marginal) / 100)
          : null
        : 0;
  } else if (withinTenYears === true && profit !== null) {
    if (profit < ESTG_23_FREIGRENZE_EUR) {
      estg23Status = 'within_10y_below_1000_freigrenze_if_no_other_gains';
      withinFreigrenze = true;
      taxableProfitScenarioEur = 0;
      estimatedEstg23TaxEur = 0;
    } else {
      // § 23 Abs. 3 Satz 5 EStG: 1.000 € is a Freigrenze, NOT a Freibetrag — full profit becomes taxable!
      estg23Status = 'within_10y_full_profit_taxable_scenario';
      taxableProfitScenarioEur = round2(profit);
      estimatedEstg23TaxEur = marginal !== null ? round2((profit * marginal) / 100) : null;
    }
  }

  const warnings = [];
  if (withinTenYears === true && profit !== null && profit >= ESTG_23_FREIGRENZE_EUR) {
    warnings.push(
      `§ 23 EStG Szenario: Bei ${months} Monaten Haltedauer (< 10 Jahre) und ${round2(profit)} EUR Modellgewinn ist die 1.000-€-Freigrenze (kein Freibetrag!) erreicht/überschritten — der gesamte Gewinn kann steuerpflichtig sein.`,
    );
    if (marginal === null) {
      warnings.push(
        'Kein Grenzsteuersatz (marginal_income_tax_percent) angegeben; geschätzte §-23-Steuer bleibt offen.',
      );
    }
  } else if (withinTenYears === true && withinFreigrenze) {
    warnings.push(
      `§ 23 EStG Szenario: Modellgewinn (${round2(profit)} EUR) liegt unter der 1.000-€-Freigrenze (kein Freibetrag!). Weitere private Veräußerungsgewinne im selben Kalenderjahr heben die Freigrenze vollständig auf.`,
    );
  } else if (withinTenYears === false) {
    warnings.push(
      `§ 23 EStG Szenario: ${months} Monate Haltedauer (>= 10 Jahre) liegen außerhalb der regulären privaten 10-Jahres-Frist; gilt nicht bei Betriebsvermögen oder gewerblichem Grundstückshandel.`,
    );
  }

  if (commercialTradingRisk === 'elevated_above_3_object_limit') {
    warnings.push(
      `3-Objekt-Grenze überschritten (${priorSales} Vorverkäufe + 1 geplanter Verkauf = ${totalSales5y} Objekte in 5 Jahren): Erhöhtes Risiko eines gewerblichen Grundstückshandels (ESt + ggf. GewSt auch nach > 10 Jahren Haltedauer). Steuerberatung erforderlich.`,
    );
  } else if (commercialTradingRisk === 'at_3_object_threshold') {
    warnings.push(
      `3-Objekt-Grenze erreicht (${priorSales} Vorverkäufe + 1 geplanter Verkauf = 3 Objekte in 5 Jahren): Jeder weitere Verkauf im 5-Jahres-Zeitraum kann gewerblichen Grundstückshandel auslösen.`,
    );
  }

  warnings.push(
    'Unverbindlicher steuerlicher Szenariohinweis ohne Steuerberatung (tax_advice: false, tax_verified: false). Solidaritätszuschlag, Kirchensteuer, Abschreibungen, Verlustverrechnung und Gewerbesteuer separat steuerlich prüfen.',
  );

  return {
    tax_advice: false,
    tax_verified: false,
    inputs: {
      profit_eur: profit === null ? null : round2(profit),
      holding_months: months,
      marginal_income_tax_percent: marginal,
      prior_private_sales_5y: priorSales,
      projected_sales_5y: totalSales5y,
    },
    estg_23: {
      holding_period_threshold_months: ESTG_23_HOLDING_MONTHS,
      within_10_year_window: withinTenYears,
      freigrenze_eur: ESTG_23_FREIGRENZE_EUR,
      freigrenze_is_not_freibetrag: true,
      within_freigrenze_assuming_no_other_gains: withinFreigrenze,
      status: estg23Status,
      taxable_profit_scenario_eur: taxableProfitScenarioEur,
      estimated_tax_eur: estimatedEstg23TaxEur,
    },
    three_object_rule: {
      threshold_sales_in_5y: THREE_OBJECT_LIMIT,
      prior_private_sales_5y: priorSales,
      projected_sales_5y: totalSales5y,
      risk_status: commercialTradingRisk,
    },
    warnings,
  };
}
