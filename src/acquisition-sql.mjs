import {TAX} from './core.mjs';
// Same coarse acquisition assumptions as acquisitionEstimate; no development costs.
export function acquisitionSQL(filters){
 const stateCases=Object.entries(TAX).map(([state,rate])=>"WHEN '"+state+"' THEN "+rate).join(' ');
 return {sql:"asking_price + CASE WHEN asking_price<=2500 THEN 0 ELSE asking_price * CASE state "+stateCases+" ELSE .065 END END + max(?,asking_price*.02) + asking_price*max(?,COALESCE(json_extract(payload,'$.intermediation.commission_percent_claim'),0))/100 + ?",args:[filters.purchase_fee_min_eur,filters.purchase_broker_percent,filters.reserve_eur]};
}
