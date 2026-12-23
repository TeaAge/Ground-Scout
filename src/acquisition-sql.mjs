import { TAX } from './core.mjs';
// Same coarse acquisition assumptions as acquisitionEstimate; no development costs.
export function acquisitionSQL(filters) {
  const stateCases = Object.entries(TAX)
    .map(([state, rate]) => "WHEN '" + state + "' THEN " + rate)
    .join(' ');
  const baseExpr =
    "CASE WHEN source='auction' THEN json_extract(payload,'$.valuation_eur') ELSE asking_price END";
  return {
    sql:
      "CASE WHEN COALESCE(json_extract(payload,'$.cost_review_required'),0)=1 OR COALESCE(json_extract(payload,'$.price_unit_ambiguous'),0)=1 OR COALESCE(json_extract(payload,'$.price_review_required'),0)=1 OR COALESCE(json_extract(payload,'$.price_refresh_required'),0)=1 OR COALESCE(json_extract(payload,'$.object_selection_required'),0)=1 OR COALESCE(json_extract(payload,'$.reserved'),0)=1 OR COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=1 OR json_extract(payload,'$.acquisition_subject') IN ('leasehold','rental') OR json_extract(payload,'$.germany_scope_status')='outside_germany_claim' OR (source='auction' AND COALESCE(json_extract(payload,'$.valuation_eur'),0)<=0) OR (source!='auction' AND asking_price IS NULL) THEN NULL ELSE ceil(" +
      baseExpr +
      ' + CASE WHEN ' +
      baseExpr +
      '<=2500 THEN 0 ELSE ' +
      baseExpr +
      ' * CASE state ' +
      stateCases +
      ' ELSE .065 END END + max(?,' +
      baseExpr +
      "*(CASE WHEN source='auction' THEN .01 ELSE .02 END)) + max(" +
      baseExpr +
      "*max(?,COALESCE(json_extract(payload,'$.intermediation.commission_percent_claim'),0))/100,COALESCE(json_extract(payload,'$.intermediation.commission_fixed_eur_claim'),0)) + ?) END",
    args: [filters.purchase_fee_min_eur, filters.purchase_broker_percent, filters.reserve_eur],
  };
}
