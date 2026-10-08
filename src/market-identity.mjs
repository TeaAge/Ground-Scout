import {publicURL} from './network.mjs';
import {textHash} from './evidence.mjs';
import {withMediation} from './intermediation.mjs';
export function canonicalURL(raw){
 const u=publicURL(raw);for(const k of [...u.searchParams.keys()])if(/^(?:ref|referrer|tracking|_ga|_gl)$/i.test(k))u.searchParams.delete(k);u.searchParams.sort();return u.href;
}
export async function recordKey(r){
 if(/^zvg:/.test(r.id||''))return textHash(r.id);
 const u=new URL(canonicalURL(r.source_url)),fid=u.searchParams.get('FID')||u.searchParams.get('fid');
 if(fid&&/^\d+\.\d+\.\d+$/.test(fid))return textHash(u.hostname+'|FID='+fid);
 return textHash(u.href+(r.listing_identity==='object_url'?'':'|'+String(r.property_key||r.title).toLocaleLowerCase('de-DE').replace(/\s+/g,' ').trim()));
}
export function mergeListing(old,incoming){
 const r=withMediation(incoming);if(!old)return {...r,conflicts:r.conflicts||[],observed_source_urls:[r.provenance?.url||r.source_url]};
 const conflicts=[...(old.conflicts||[])];for(const field of ['price_eur','area_m2','valuation_eur','minimum_offer_eur'])if(old[field]!=null&&r[field]!=null&&old[field]!==r[field])conflicts.push({field,old_value:old[field],new_value:r[field],old_source:old.provenance?.url||old.source_url,new_source:r.provenance?.url||r.source_url,observed_at:r.fetched_at,status:'unresolved_source_difference'});
 const detail=old.extraction_stage==='detail'&&r.extraction_stage!=='detail'||old.source_capture_origin!=='user_submitted_browser_html'&&r.source_capture_origin==='user_submitted_browser_html';const merged=detail?{...r,...old,last_observed_at:r.fetched_at}:{...old,...r};
 for(const field of ['price_eur','area_m2','valuation_eur','minimum_offer_eur','reference_value_eur','case_number','auction_date'])if(merged[field]==null&&old[field]!=null)merged[field]=old[field];
 if(!detail&&(r.price_unit_ambiguous||r.price_kind&& !/^asking_price/.test(r.price_kind))){merged.previous_price_claim_eur=old.price_eur??null;merged.price_eur=null;}
 merged.documents=[...new Map([...(old.documents||[]),...(r.documents||[])].map(d=>[d.url,d])).values()];
 merged.conflicts=[...new Map(conflicts.map(c=>[c.field+'|'+c.old_value+'|'+c.new_value,c])).values()].slice(-30);
 merged.observed_source_urls=[...new Set([...(old.observed_source_urls||[]),r.provenance?.url||r.source_url])].slice(-30);
 merged.price_verified=false;merged.permission_verified=false;merged.confirmed_undervaluation=false;merged.intermediation=r.intermediation.broker_indicated?r.intermediation:old.intermediation?.broker_indicated?old.intermediation:r.intermediation;
 return merged;
}
